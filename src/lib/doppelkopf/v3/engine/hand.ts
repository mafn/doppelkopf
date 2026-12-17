import {
  playPhaseHandler,
  povertyAcceptancePhaseHandler,
  povertyExchangePhaseHandler,
  reservationsPhaseHandler,
} from "../phases";
import type { DealResult } from "../prng";
import type { CompiledRulesetV3 } from "../rules";
import type { SettlementResultV3 } from "../scoring";
import type { LegalActionV3 } from "./contracts/actions";
import type { Seat } from "./contracts/core";
import {
  createInitialHandState,
  isValidSeat,
  legalActionsForHand,
  transitionHand,
  validateHandInvariants,
  type AuthoritativeHandStateV3,
  type HandTransitionResultV3,
  type InitialHandResultV3,
  type InvariantLevel,
  type InvariantViolation,
  type PhaseHandlerRegistryV3,
  type TransitionHandOptions,
} from "./kernel";

export interface CreateHandOptions {
  readonly rules: CompiledRulesetV3;
  readonly seed: number;
  readonly dealer: Seat;
  readonly dealOverride?: DealResult;
  readonly invariantLevel?: InvariantLevel;
}

export type ApplyActionOptions = TransitionHandOptions;

/**
 * Default phase handler registry wiring all 4 active Doppelkopf V3 phases.
 * Phase logic remains owned by each phase module under `v3/phases/`.
 */
export const DEFAULT_PHASE_REGISTRY_V3: PhaseHandlerRegistryV3 = Object.freeze({
  reservations: reservationsPhaseHandler,
  poverty_acceptance: povertyAcceptancePhaseHandler,
  poverty_exchange: povertyExchangePhaseHandler,
  play: playPhaseHandler,
});

/**
 * Create a new authoritative Doppelkopf V3 hand state with bound rules and
 * deterministic initial deal.
 */
export function createHand(options: CreateHandOptions): InitialHandResultV3 {
  return createInitialHandState(options);
}

/**
 * Compute the ordered, stable set of legal actions for the current hand state.
 * Returns an empty frozen array for completed hands and at least one legal
 * action for every nonterminal state.
 */
export function legalActionsFor(
  state: AuthoritativeHandStateV3,
): readonly LegalActionV3[] {
  return legalActionsForHand(state, DEFAULT_PHASE_REGISTRY_V3);
}

/**
 * Atomically apply a raw action payload for `seat` against `state`.
 */
export function applyAction(
  state: AuthoritativeHandStateV3,
  seat: Seat,
  action: unknown,
  options?: ApplyActionOptions,
): HandTransitionResultV3 {
  return transitionHand(
    state,
    seat,
    action,
    DEFAULT_PHASE_REGISTRY_V3,
    options,
  );
}

/**
 * Atomically apply a previously computed `LegalActionV3` for `seat` against
 * `state` without recomputing `legalActionsFor(state)`.
 */
export function applyLegalAction(
  state: AuthoritativeHandStateV3,
  seat: Seat,
  legalAction: LegalActionV3,
  options?: ApplyActionOptions,
): HandTransitionResultV3 {
  return applyAction(state, seat, legalAction.action, options);
}

/**
 * Atomically apply a legal action identified by its stable `actionId`.
 *
 * Rejects completed hands with `"wrong_phase"`, non-active seats with
 * `"wrong_seat"`, and unrecognized action IDs with `"unknown_action"`,
 * without mutating `state`.
 */
export function applyActionById(
  state: AuthoritativeHandStateV3,
  seat: Seat,
  actionId: string,
  options?: ApplyActionOptions,
): HandTransitionResultV3 {
  if (state.phase === "completed") {
    return Object.freeze({
      accepted: false as const,
      state,
      reason: "wrong_phase" as const,
      detail: "Cannot apply actions to a completed hand",
    });
  }

  if (
    !Object.prototype.hasOwnProperty.call(
      DEFAULT_PHASE_REGISTRY_V3,
      state.phase,
    )
  ) {
    return Object.freeze({
      accepted: false as const,
      state,
      reason: "wrong_phase" as const,
      detail: `No phase handler registered for phase "${String(state.phase)}"`,
    });
  }

  if (!isValidSeat(seat) || seat !== state.activeSeat) {
    return Object.freeze({
      accepted: false as const,
      state,
      reason: "wrong_seat" as const,
      detail: `Expected activeSeat ${String(state.activeSeat)}, got ${String(seat)}`,
    });
  }

  const legalActions = legalActionsFor(state);
  const matched =
    typeof actionId === "string"
      ? legalActions.find((entry) => entry.actionId === actionId)
      : undefined;

  if (matched === undefined) {
    return Object.freeze({
      accepted: false as const,
      state,
      reason: "unknown_action" as const,
      detail: `Unknown or illegal actionId "${String(actionId)}" in phase "${state.phase}"`,
    });
  }

  return applyAction(state, seat, matched.action, options);
}

/**
 * Return the typed settlement result if and only if the hand has completed
 * with a `"settled"` outcome; otherwise `null`.
 */
export function inspectSettlement(
  state: AuthoritativeHandStateV3,
): SettlementResultV3 | null {
  if (state.phase !== "completed" || state.outcome?.type !== "settled") {
    return null;
  }
  return state.outcome.summary;
}

/**
 * Return `true` iff the hand has reached the terminal `"completed"` phase
 * (either settled or redeal).
 */
export function isHandCompleted(state: AuthoritativeHandStateV3): boolean {
  return state.phase === "completed";
}

/**
 * Validate hand invariants at the requested level without throwing.
 */
export function validateHand(
  state: AuthoritativeHandStateV3,
  level?: InvariantLevel,
): readonly InvariantViolation[] {
  return validateHandInvariants(state, level);
}
