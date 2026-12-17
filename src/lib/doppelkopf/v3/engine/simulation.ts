import { hashCanonicalWithDomain } from "../codec";
import { createPrng, SEATS, type PortablePrng } from "../prng";
import type { CompiledRulesetV3 } from "../rules";
import type { LegalActionV3 } from "./contracts/actions";
import type { Seat, SeatUtility } from "./contracts/core";
import type { AgentObservationV3 } from "./contracts/observation";
import {
  applyLegalAction,
  createHand,
  inspectSettlement,
  isHandCompleted,
  legalActionsFor,
} from "./hand";
import { hashHandState, type InvariantLevel } from "./kernel";
import { observationFor } from "./observation";

export const SIMULATION_TRAJECTORY_HASH_DOMAIN = "doko-sim-trajectory-v3";
export const SIMULATION_BATCH_HASH_DOMAIN = "doko-sim-batch-v3";
export const DEFAULT_MAX_SIMULATION_STEPS = 256;

export type SimulationErrorCode =
  | "empty_legal_actions"
  | "invalid_action_id"
  | "action_rejected"
  | "max_steps_exceeded"
  | "missing_active_seat"
  | "missing_outcome"
  | "utility_not_zero_sum"
  | "invalid_worker_count"
  | "invalid_max_steps";

export interface SimulationErrorContext {
  readonly seed?: number;
  readonly step?: number;
  readonly seat?: Seat | null;
  readonly actionId?: string;
  readonly reason?: string;
}

/**
 * Hard-failure error thrown by the V3 deterministic simulation harness whenever
 * an invariant, policy contract, action acceptance, or utility conservation
 * guarantee is violated.
 */
export class SimulationError extends Error {
  readonly code: SimulationErrorCode;
  readonly seed?: number;
  readonly step?: number;
  readonly seat?: Seat | null;
  readonly actionId?: string;
  readonly reason?: string;

  constructor(
    code: SimulationErrorCode,
    message: string,
    context?: SimulationErrorContext,
  ) {
    super(message);
    this.name = "SimulationError";
    this.code = code;
    if (context?.seed !== undefined) {
      this.seed = context.seed;
    }
    if (context?.step !== undefined) {
      this.step = context.step;
    }
    if (context?.seat !== undefined) {
      this.seat = context.seat;
    }
    if (context?.actionId !== undefined) {
      this.actionId = context.actionId;
    }
    if (context?.reason !== undefined) {
      this.reason = context.reason;
    }
  }
}

export interface SyncDecisionAgentV3 {
  readonly id: string;
  selectActionId(
    observation: AgentObservationV3,
    legalActions: readonly LegalActionV3[],
    rng: PortablePrng,
  ): string;
}

export interface SimulatedStepV3 {
  readonly step: number;
  readonly seat: Seat;
  readonly actionId: string;
  readonly stateHashBefore: string;
  readonly stateHashAfter: string;
}

export interface HandSimulationResultV3 {
  readonly rulesetId: string;
  readonly rulesetHash: string;
  readonly seed: number;
  readonly dealer: Seat;
  readonly decisions: number;
  readonly outcomeType: "settled" | "redeal";
  readonly utility: SeatUtility | null;
  readonly finalStateHash: string;
  readonly trajectoryHash: string;
  readonly trajectory?: readonly SimulatedStepV3[];
}

export interface SimulateHandOptions {
  readonly rules: CompiledRulesetV3;
  readonly seed: number;
  readonly dealer: Seat;
  readonly agent?: SyncDecisionAgentV3;
  readonly policySeed?: number;
  readonly captureTrajectory?: boolean;
  readonly invariantLevel?: InvariantLevel;
  readonly maxSteps?: number;
}

export interface SimulateBatchOptions {
  readonly rules: CompiledRulesetV3;
  readonly seeds: readonly number[];
  readonly agent?: SyncDecisionAgentV3;
  readonly invariantLevel?: InvariantLevel;
  readonly captureTrajectory?: boolean;
  readonly maxSteps?: number;
  readonly dealer?: Seat;
}

export interface SimulateBatchPartitionedOptions extends SimulateBatchOptions {
  readonly workerCount: number;
}

export interface BatchSimulationSummaryV3 {
  readonly rulesetId: string;
  readonly rulesetHash: string;
  readonly handCount: number;
  readonly settledCount: number;
  readonly redealCount: number;
  readonly totalDecisions: number;
  readonly cumulativeUtility: SeatUtility;
  readonly batchHash: string;
  readonly results: readonly HandSimulationResultV3[];
}

/**
 * Create a deterministic synchronous agent that selects uniformly from the
 * provided legal actions using the supplied `PortablePrng`.
 */
export function createLegalRandomAgent(
  id = "legal-random-v3",
): SyncDecisionAgentV3 {
  return Object.freeze({
    id,
    selectActionId(
      observation: AgentObservationV3,
      legalActions: readonly LegalActionV3[],
      rng: PortablePrng,
    ): string {
      if (legalActions.length === 0) {
        throw new SimulationError(
          "empty_legal_actions",
          `Agent "${id}" received an empty legal action set in phase "${observation.phase}" at step ${String(observation.public.step)}`,
          {
            step: observation.public.step,
            seat: observation.public.activeSeat,
          },
        );
      }
      const chosen = legalActions[rng.nextInt(legalActions.length)]!;
      return chosen.actionId;
    },
  });
}

const DEFAULT_LEGAL_RANDOM_AGENT: SyncDecisionAgentV3 =
  createLegalRandomAgent();

function assertZeroSumUtility(
  utility: SeatUtility,
  context: { readonly label: string; readonly seed?: number },
): SeatUtility {
  let sum = 0;
  for (const seat of SEATS) {
    const value = utility[seat];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new SimulationError(
        "utility_not_zero_sum",
        `${context.label} has non-finite utility for seat ${String(seat)}: ${String(value)}`,
        context.seed !== undefined ? { seed: context.seed, seat } : { seat },
      );
    }
    sum += value;
  }

  if (sum !== 0) {
    throw new SimulationError(
      "utility_not_zero_sum",
      `${context.label} utility does not sum to zero (sum=${String(sum)})`,
      context.seed !== undefined ? { seed: context.seed } : undefined,
    );
  }

  return Object.freeze({
    0: utility[0],
    1: utility[1],
    2: utility[2],
    3: utility[3],
  });
}

function dealerForSeed(seed: number, fixedDealer?: Seat): Seat {
  if (fixedDealer !== undefined) {
    return fixedDealer;
  }
  return ((seed >>> 0) % 4) as Seat;
}

/**
 * Run a single complete headless Doppelkopf V3 hand to terminal completion
 * (`settled` or `redeal`).
 *
 * Hard-fails with `SimulationError` on empty legal action sets, rejected or
 * malformed actions, missing outcomes, `maxSteps` overflow, or non-zero-sum
 * settlement utilities.
 */
export function simulateHand(
  options: SimulateHandOptions,
): HandSimulationResultV3 {
  const maxSteps = options.maxSteps ?? DEFAULT_MAX_SIMULATION_STEPS;
  if (!Number.isInteger(maxSteps) || maxSteps < 0) {
    throw new SimulationError(
      "invalid_max_steps",
      `maxSteps must be a non-negative integer, received: ${String(maxSteps)}`,
      { seed: options.seed },
    );
  }

  const agent = options.agent ?? DEFAULT_LEGAL_RANDOM_AGENT;
  const invariantLevel: InvariantLevel = options.invariantLevel ?? "production";
  const captureTrajectory = options.captureTrajectory === true;

  const initial = createHand({
    rules: options.rules,
    seed: options.seed,
    dealer: options.dealer,
    invariantLevel,
  });

  let state = initial.state;
  const rng = createPrng(options.policySeed ?? options.seed, "policy");
  let currentStateHash = captureTrajectory ? hashHandState(state) : "";
  const steps: SimulatedStepV3[] = [];
  const actionIds: string[] = [];
  let decisions = 0;

  while (!isHandCompleted(state)) {
    if (decisions >= maxSteps) {
      throw new SimulationError(
        "max_steps_exceeded",
        `Simulation exceeded maxSteps (${String(maxSteps)}) in phase "${state.phase}" for seed ${String(options.seed)}`,
        {
          seed: options.seed,
          step: decisions,
          seat: state.activeSeat,
        },
      );
    }

    if (state.activeSeat === null) {
      throw new SimulationError(
        "missing_active_seat",
        `Nonterminal hand in phase "${state.phase}" has null activeSeat at step ${String(decisions)}`,
        {
          seed: options.seed,
          step: decisions,
          seat: null,
        },
      );
    }

    const seat = state.activeSeat;
    const legalActions = legalActionsFor(state);
    if (legalActions.length === 0) {
      throw new SimulationError(
        "empty_legal_actions",
        `Empty legal action set in nonterminal phase "${state.phase}" for seat ${String(seat)} at step ${String(decisions)}`,
        {
          seed: options.seed,
          step: decisions,
          seat,
        },
      );
    }

    const legalById = new Map<string, LegalActionV3>();
    for (const entry of legalActions) {
      Object.freeze(entry.action);
      if ("cards" in entry.action && Array.isArray(entry.action.cards)) {
        Object.freeze(entry.action.cards);
      }
      Object.freeze(entry);
      legalById.set(entry.actionId, entry);
    }

    const observation = observationFor(state, seat);
    const actionId = agent.selectActionId(observation, legalActions, rng);
    if (typeof actionId !== "string" || actionId.length === 0) {
      throw new SimulationError(
        "invalid_action_id",
        `Agent "${agent.id}" returned an invalid actionId (${String(actionId)}) at step ${String(decisions)}`,
        {
          seed: options.seed,
          step: decisions,
          seat,
        },
      );
    }

    const chosenLegalAction = legalById.get(actionId);
    if (chosenLegalAction === undefined) {
      throw new SimulationError(
        "action_rejected",
        `Agent "${agent.id}" action "${actionId}" rejected at step ${String(decisions)} (unknown_action): Unknown or illegal actionId "${actionId}" in phase "${state.phase}"`,
        {
          seed: options.seed,
          step: decisions,
          seat,
          actionId,
          reason: "unknown_action",
        },
      );
    }

    const transition = applyLegalAction(state, seat, chosenLegalAction, {
      invariantLevel,
    });
    if (!transition.accepted) {
      throw new SimulationError(
        "action_rejected",
        `Agent "${agent.id}" action "${actionId}" rejected at step ${String(decisions)} (${transition.reason}): ${transition.detail}`,
        {
          seed: options.seed,
          step: decisions,
          seat,
          actionId,
          reason: transition.reason,
        },
      );
    }

    const nextState = transition.state;
    actionIds.push(actionId);

    if (captureTrajectory) {
      const nextStateHash = hashHandState(nextState);
      steps.push(
        Object.freeze({
          step: decisions,
          seat,
          actionId,
          stateHashBefore: currentStateHash,
          stateHashAfter: nextStateHash,
        }),
      );
      currentStateHash = nextStateHash;
    }

    state = nextState;
    decisions += 1;
  }

  if (state.outcome === null) {
    throw new SimulationError(
      "missing_outcome",
      `Completed hand for seed ${String(options.seed)} is missing terminal outcome`,
      {
        seed: options.seed,
        step: decisions,
      },
    );
  }

  const finalStateHash = captureTrajectory
    ? currentStateHash
    : hashHandState(state);
  const trajectoryHash = hashCanonicalWithDomain(
    SIMULATION_TRAJECTORY_HASH_DOMAIN,
    actionIds,
  );

  let outcomeType: "settled" | "redeal";
  let utility: SeatUtility | null;

  if (state.outcome.type === "redeal") {
    outcomeType = "redeal";
    utility = null;
  } else {
    outcomeType = "settled";
    const settlement = inspectSettlement(state);
    const rawUtility = settlement?.utility ?? state.outcome.utility;
    utility = assertZeroSumUtility(rawUtility, {
      label: `Settled hand (seed=${String(options.seed)})`,
      seed: options.seed,
    });
  }

  if (captureTrajectory) {
    return Object.freeze({
      rulesetId: options.rules.id,
      rulesetHash: options.rules.hash,
      seed: options.seed,
      dealer: options.dealer,
      decisions,
      outcomeType,
      utility,
      finalStateHash,
      trajectoryHash,
      trajectory: Object.freeze(steps),
    });
  }

  return Object.freeze({
    rulesetId: options.rules.id,
    rulesetHash: options.rules.hash,
    seed: options.seed,
    dealer: options.dealer,
    decisions,
    outcomeType,
    utility,
    finalStateHash,
    trajectoryHash,
  });
}

/**
 * Deterministically partition a seed list into `workerCount` contiguous chunks.
 * Flattening the returned partitions in order always reproduces `seeds` verbatim,
 * preserving canonical seed-to-result ordering regardless of `workerCount`.
 */
export function partitionSeeds(
  seeds: readonly number[],
  workerCount: number,
): readonly (readonly number[])[] {
  if (!Number.isInteger(workerCount) || workerCount < 1) {
    throw new SimulationError(
      "invalid_worker_count",
      `workerCount must be a positive integer (>= 1), received: ${String(workerCount)}`,
    );
  }

  const partitions: (readonly number[])[] = new Array(workerCount);
  const baseSize = Math.floor(seeds.length / workerCount);
  const remainder = seeds.length % workerCount;

  let offset = 0;
  for (let i = 0; i < workerCount; i += 1) {
    const size = baseSize + (i < remainder ? 1 : 0);
    partitions[i] = Object.freeze(seeds.slice(offset, offset + size));
    offset += size;
  }

  return Object.freeze(partitions);
}

function summarizeBatchResults(
  rules: CompiledRulesetV3,
  results: readonly HandSimulationResultV3[],
): BatchSimulationSummaryV3 {
  let settledCount = 0;
  let redealCount = 0;
  let totalDecisions = 0;
  const cumulative = { 0: 0, 1: 0, 2: 0, 3: 0 };

  for (let i = 0; i < results.length; i += 1) {
    const result = results[i]!;
    totalDecisions += result.decisions;
    if (result.outcomeType === "settled") {
      settledCount += 1;
      if (result.utility !== null) {
        cumulative[0] += result.utility[0];
        cumulative[1] += result.utility[1];
        cumulative[2] += result.utility[2];
        cumulative[3] += result.utility[3];
      }
    } else {
      redealCount += 1;
    }
  }

  const cumulativeUtility = assertZeroSumUtility(cumulative, {
    label: `Batch summary (ruleset=${rules.id}, hands=${String(results.length)})`,
  });
  const frozenResults = Object.freeze([...results]);
  const batchHash = hashCanonicalWithDomain(
    SIMULATION_BATCH_HASH_DOMAIN,
    frozenResults,
  );

  return Object.freeze({
    rulesetId: rules.id,
    rulesetHash: rules.hash,
    handCount: frozenResults.length,
    settledCount,
    redealCount,
    totalDecisions,
    cumulativeUtility,
    batchHash,
    results: frozenResults,
  });
}

function runSeedSlice(
  seeds: readonly number[],
  options: Omit<SimulateBatchOptions, "seeds">,
): HandSimulationResultV3[] {
  const results: HandSimulationResultV3[] = new Array(seeds.length);
  for (let i = 0; i < seeds.length; i += 1) {
    const seed = seeds[i]!;
    results[i] = simulateHand({
      rules: options.rules,
      seed,
      dealer: dealerForSeed(seed, options.dealer),
      agent: options.agent,
      invariantLevel: options.invariantLevel,
      captureTrajectory: options.captureTrajectory,
      maxSteps: options.maxSteps,
    });
  }
  return results;
}

/**
 * Execute a deterministic batch of headless hands in canonical seed order.
 */
export function simulateBatch(
  options: SimulateBatchOptions,
): BatchSimulationSummaryV3 {
  const results = runSeedSlice(options.seeds, options);
  return summarizeBatchResults(options.rules, results);
}

/**
 * Partition `seeds` across `workerCount` independent slices, execute each slice
 * independently, and merge results back in canonical seed order.
 *
 * Guarantees byte-identical `batchHash`, `results`, and `cumulativeUtility`
 * across any valid `workerCount` (`1`, `8`, `32`, ...).
 */
export function simulateBatchPartitioned(
  options: SimulateBatchPartitionedOptions,
): BatchSimulationSummaryV3 {
  const partitions = partitionSeeds(options.seeds, options.workerCount);
  const partitionResults: HandSimulationResultV3[][] = partitions.map(
    (partition) => runSeedSlice(partition, options),
  );

  const merged: HandSimulationResultV3[] = [];
  for (let i = 0; i < partitionResults.length; i += 1) {
    const slice = partitionResults[i]!;
    for (let j = 0; j < slice.length; j += 1) {
      merged.push(slice[j]!);
    }
  }

  return summarizeBatchResults(options.rules, merged);
}
