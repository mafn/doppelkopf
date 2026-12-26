import {
  CanonicalCodecError,
  assertKnownSchema,
  encodeCanonicalJson,
  hashCanonicalWithDomain,
} from "../codec";
import type { DealResult } from "../prng";
import {
  COMPILED_RULESET_SCHEMA,
  compileRuleset,
  deepFreeze,
  type CompiledRulesetV3,
} from "../rules";
import type { EngineSchemaV3, ReplaySchemaV3 } from "./contracts/core";
import type {
  AuthoritativeGameReplayV3,
  ReplayStepV3,
} from "./contracts/replay";
import { applyActionById, createHand } from "./hand";
import {
  hashHandState,
  type AuthoritativeHandStateV3,
  type InvariantLevel,
} from "./kernel";
import { ENGINE_VERSION_V3 } from "./manifest";

export const REPLAY_SCHEMA_V3: ReplaySchemaV3 = "doko-replay-v3";
export const ENGINE_SCHEMA_V3: EngineSchemaV3 = "doko-engine-v3";
export const REPLAY_HASH_DOMAIN = "doko-replay-v3" as const;

export type ReplayErrorCode =
  | "INVALID_SCHEMA"
  | "RULESET_MISMATCH"
  | "HASH_MISMATCH"
  | "ILLEGAL_STEP"
  | "MALFORMED_REPLAY";

export class ReplayError extends Error {
  readonly code: ReplayErrorCode;
  readonly stepIndex: number | null;

  constructor(code: ReplayErrorCode, message: string, stepIndex?: number) {
    super(message);
    this.name = "ReplayError";
    this.code = code;
    this.stepIndex = stepIndex ?? null;
  }
}

export interface ExecuteReplayOptions {
  readonly expectedRuleset?: CompiledRulesetV3;
  readonly invariantLevel?: InvariantLevel;
  readonly dealOverride?: DealResult;
}

export interface ExecuteReplayResult {
  readonly finalState: AuthoritativeHandStateV3;
  readonly finalStateHash: string;
  readonly replayHash: string;
}

const SEMVER_PATTERN = /^\d+\.\d+\.\d+$/;
const ENGINE_MAJOR_VERSION_V3 = ENGINE_VERSION_V3.split(".")[0]!;

function isCompatibleEngineVersion(version: unknown): version is string {
  return (
    typeof version === "string" &&
    SEMVER_PATTERN.test(version) &&
    version.split(".")[0] === ENGINE_MAJOR_VERSION_V3
  );
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function cloneAndValidateStep(step: unknown, stepIndex: number): ReplayStepV3 {
  if (!isPlainRecord(step)) {
    throw new ReplayError(
      "MALFORMED_REPLAY",
      `Replay step ${stepIndex} must be an object`,
      stepIndex,
    );
  }

  const { actionId, stateHashBefore, stateHashAfter, stepHash } = step;

  if (typeof actionId !== "string" || actionId.length === 0) {
    throw new ReplayError(
      "MALFORMED_REPLAY",
      `Replay step ${stepIndex} has an invalid actionId`,
      stepIndex,
    );
  }
  if (typeof stateHashBefore !== "string" || stateHashBefore.length === 0) {
    throw new ReplayError(
      "MALFORMED_REPLAY",
      `Replay step ${stepIndex} has an invalid stateHashBefore`,
      stepIndex,
    );
  }
  if (typeof stateHashAfter !== "string" || stateHashAfter.length === 0) {
    throw new ReplayError(
      "MALFORMED_REPLAY",
      `Replay step ${stepIndex} has an invalid stateHashAfter`,
      stepIndex,
    );
  }
  if (
    stepHash !== undefined &&
    (typeof stepHash !== "string" || stepHash.length === 0)
  ) {
    throw new ReplayError(
      "MALFORMED_REPLAY",
      `Replay step ${stepIndex} has an invalid stepHash`,
      stepIndex,
    );
  }

  if (stepHash !== undefined) {
    return {
      actionId,
      stateHashBefore,
      stateHashAfter,
      stepHash,
    };
  }

  return {
    actionId,
    stateHashBefore,
    stateHashAfter,
  };
}

function assertReplaySchemaField<T extends string>(
  schema: unknown,
  allowed: readonly T[],
  fieldName: string,
): asserts schema is T {
  try {
    assertKnownSchema(schema, allowed);
  } catch (err) {
    if (err instanceof CanonicalCodecError) {
      throw new ReplayError(
        "INVALID_SCHEMA",
        `Invalid ${fieldName}: ${err.message}`,
      );
    }
    throw err;
  }
}

/**
 * Construct a deeply frozen `ReplayStepV3` capturing the exact authoritative
 * state hashes immediately before and after applying `actionId`.
 *
 * `stepHash` is included only when explicitly provided (never as `undefined`).
 */
export function buildReplayStep(
  before: AuthoritativeHandStateV3,
  actionId: string,
  after: AuthoritativeHandStateV3,
  stepHash?: string,
): ReplayStepV3 {
  if (typeof actionId !== "string" || actionId.length === 0) {
    throw new ReplayError(
      "MALFORMED_REPLAY",
      "buildReplayStep requires a non-empty actionId string",
    );
  }
  if (
    stepHash !== undefined &&
    (typeof stepHash !== "string" || stepHash.length === 0)
  ) {
    throw new ReplayError(
      "MALFORMED_REPLAY",
      "buildReplayStep requires stepHash to be a non-empty string when provided",
    );
  }

  const stateHashBefore = hashHandState(before);
  const stateHashAfter = hashHandState(after);

  if (stepHash !== undefined) {
    return deepFreeze<ReplayStepV3>({
      actionId,
      stateHashBefore,
      stateHashAfter,
      stepHash,
    });
  }

  return deepFreeze<ReplayStepV3>({
    actionId,
    stateHashBefore,
    stateHashAfter,
  });
}

/**
 * Record a deeply frozen `AuthoritativeGameReplayV3` from an initial hand state
 * and its ordered replay steps.
 */
export function recordHandReplay(
  initialState: AuthoritativeHandStateV3,
  steps: readonly ReplayStepV3[],
): AuthoritativeGameReplayV3 {
  if (!isPlainRecord(initialState) || !isPlainRecord(initialState.definition)) {
    throw new ReplayError(
      "MALFORMED_REPLAY",
      "recordHandReplay requires a valid AuthoritativeHandStateV3",
    );
  }
  if (!Array.isArray(steps)) {
    throw new ReplayError(
      "MALFORMED_REPLAY",
      "recordHandReplay requires steps to be an array",
    );
  }

  const normalizedSteps = steps.map((step, index) =>
    cloneAndValidateStep(step, index),
  );

  return deepFreeze<AuthoritativeGameReplayV3>({
    replaySchema: REPLAY_SCHEMA_V3,
    engineVersion: ENGINE_VERSION_V3,
    definition: initialState.definition,
    steps: normalizedSteps,
  });
}

/**
 * Deterministically re-execute a recorded `AuthoritativeGameReplayV3`, failing
 * closed with `ReplayError` on schema mismatches, ruleset hash mismatches,
 * pre/post state hash divergence, or illegal/corrupted steps.
 */
export function executeReplay(
  replay: AuthoritativeGameReplayV3,
  options?: ExecuteReplayOptions,
): ExecuteReplayResult {
  if (!isPlainRecord(replay)) {
    throw new ReplayError("MALFORMED_REPLAY", "Replay must be an object");
  }

  assertReplaySchemaField(
    replay.replaySchema,
    [REPLAY_SCHEMA_V3] as const,
    "replaySchema",
  );

  if (!isCompatibleEngineVersion(replay.engineVersion)) {
    throw new ReplayError(
      "INVALID_SCHEMA",
      `Unsupported replay engineVersion: expected major version "${ENGINE_MAJOR_VERSION_V3}.x.y", got "${String(replay.engineVersion)}"`,
    );
  }

  const definition = replay.definition;
  if (!isPlainRecord(definition)) {
    throw new ReplayError(
      "MALFORMED_REPLAY",
      "Replay definition must be an object",
    );
  }

  assertReplaySchemaField(
    definition.engineSchema,
    [ENGINE_SCHEMA_V3] as const,
    "definition.engineSchema",
  );

  const rules = definition.rules;
  if (!isPlainRecord(rules)) {
    throw new ReplayError(
      "MALFORMED_REPLAY",
      "Replay definition.rules must be an object",
    );
  }

  assertReplaySchemaField(
    rules.schema,
    [COMPILED_RULESET_SCHEMA] as const,
    "definition.rules.schema",
  );

  const compiled = compileRuleset(rules.spec);
  if (!compiled.ok) {
    throw new ReplayError(
      "MALFORMED_REPLAY",
      `Replay definition.rules.spec failed ruleset compilation: ${compiled.diagnostics.map((d) => d.message).join("; ")}`,
    );
  }

  let encodedEmbeddedRules: string;
  let encodedCompiledRules: string;
  try {
    encodedEmbeddedRules = encodeCanonicalJson(rules);
    encodedCompiledRules = encodeCanonicalJson(compiled.ruleset);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ReplayError(
      "MALFORMED_REPLAY",
      `Failed to canonicalize replay definition.rules: ${message}`,
    );
  }

  if (encodedEmbeddedRules !== encodedCompiledRules) {
    throw new ReplayError(
      "MALFORMED_REPLAY",
      "Replay definition.rules does not match the compiled ruleset derived from its spec",
    );
  }

  const verifiedRules = compiled.ruleset;

  if (
    typeof definition.rulesetHash !== "string" ||
    definition.rulesetHash !== verifiedRules.hash ||
    typeof definition.rulesetId !== "string" ||
    definition.rulesetId !== verifiedRules.id
  ) {
    throw new ReplayError(
      "RULESET_MISMATCH",
      `Replay definition ruleset mismatch: definition (${String(definition.rulesetId)} / ${String(definition.rulesetHash)}) does not match compiled rules (${verifiedRules.id} / ${verifiedRules.hash})`,
    );
  }

  if (options?.expectedRuleset !== undefined) {
    const expected = options.expectedRuleset;
    let encodedExpected: string;
    try {
      encodedExpected = encodeCanonicalJson(expected);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new ReplayError(
        "MALFORMED_REPLAY",
        `Failed to canonicalize expectedRuleset: ${message}`,
      );
    }
    if (encodedCompiledRules !== encodedExpected) {
      throw new ReplayError(
        "RULESET_MISMATCH",
        `Replay ruleset (${definition.rulesetId} / ${definition.rulesetHash}) does not match expected ruleset (${expected.id} / ${expected.hash})`,
      );
    }
  }

  if (!Array.isArray(replay.steps)) {
    throw new ReplayError("MALFORMED_REPLAY", "Replay steps must be an array");
  }

  let currentState: AuthoritativeHandStateV3;
  try {
    const initial = createHand({
      rules: verifiedRules,
      seed: definition.seed,
      dealer: definition.dealer,
      dealOverride: options?.dealOverride,
      invariantLevel: options?.invariantLevel,
    });
    currentState = initial.state;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ReplayError(
      "MALFORMED_REPLAY",
      `Failed to initialize replay hand: ${message}`,
    );
  }

  const applyOptions =
    options?.invariantLevel !== undefined
      ? { invariantLevel: options.invariantLevel }
      : undefined;

  let currentHash = hashHandState(currentState);
  const normalizedSteps: ReplayStepV3[] = [];
  for (let i = 0; i < replay.steps.length; i += 1) {
    const step = cloneAndValidateStep(replay.steps[i], i);
    normalizedSteps.push(step);

    if (currentHash !== step.stateHashBefore) {
      throw new ReplayError(
        "HASH_MISMATCH",
        `Replay step ${i} stateHashBefore mismatch: expected ${step.stateHashBefore}, got ${currentHash}`,
        i,
      );
    }

    if (currentState.activeSeat === null) {
      throw new ReplayError(
        "ILLEGAL_STEP",
        `Replay step ${i} ("${step.actionId}") cannot execute in terminal phase "${currentState.phase}"`,
        i,
      );
    }

    const result = applyActionById(
      currentState,
      currentState.activeSeat,
      step.actionId,
      applyOptions,
    );

    if (!result.accepted) {
      throw new ReplayError(
        "ILLEGAL_STEP",
        `Replay step ${i} ("${step.actionId}") rejected (${result.reason}): ${result.detail ?? "no detail"}`,
        i,
      );
    }

    const afterHash = hashHandState(result.state);
    if (afterHash !== step.stateHashAfter) {
      throw new ReplayError(
        "HASH_MISMATCH",
        `Replay step ${i} stateHashAfter mismatch: expected ${step.stateHashAfter}, got ${afterHash}`,
        i,
      );
    }

    currentState = result.state;
    currentHash = afterHash;
  }

  const finalStateHash = currentHash;
  let replayHash: string;
  try {
    replayHash = hashReplay({
      replaySchema: replay.replaySchema,
      engineVersion: replay.engineVersion,
      definition: replay.definition,
      steps: normalizedSteps,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ReplayError(
      "MALFORMED_REPLAY",
      `Failed to hash replay: ${message}`,
    );
  }

  return Object.freeze({
    finalState: currentState,
    finalStateHash,
    replayHash,
  });
}

/**
 * Compute the canonical domain-separated hash of an `AuthoritativeGameReplayV3`.
 */
export function hashReplay(replay: AuthoritativeGameReplayV3): string {
  return hashCanonicalWithDomain(REPLAY_HASH_DOMAIN, replay);
}
