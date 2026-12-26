import { SEATS } from "../../prng";
import { deepFreeze } from "../../rules";
import type { GameActionV3, LegalActionV3 } from "../contracts/actions";
import type { IllegalActionReason, Seat } from "../contracts/core";
import type { PrivateGameEvent, PublicGameEvent } from "../contracts/events";
import type { GamePhaseV3 } from "../contracts/state";
import {
  assertHandInvariants,
  HandInvariantError,
  isValidSeat,
  type InvariantLevel,
  type InvariantViolation,
} from "./invariants";
import type { AuthoritativeHandStateV3 } from "./state";

export type ActiveGamePhaseV3 = Exclude<GamePhaseV3, "completed">;

export const ACTIVE_GAME_PHASES: readonly ActiveGamePhaseV3[] = Object.freeze([
  "reservations",
  "poverty_acceptance",
  "poverty_exchange",
  "play",
]);

const KNOWN_ACTION_TYPES: ReadonlySet<GameActionV3["type"]> = new Set<
  GameActionV3["type"]
>([
  "reservation_pass",
  "throw",
  "hochzeit",
  "armut",
  "solo",
  "poverty_accept",
  "poverty_reject",
  "poverty_offer",
  "poverty_return",
  "meta_pass",
  "announce",
  "declare_schweine",
  "declare_superschweine",
  "play_card",
]);

const PHASE_ALLOWED_ACTION_TYPES: Readonly<
  Record<ActiveGamePhaseV3, ReadonlySet<GameActionV3["type"]>>
> = {
  reservations: new Set<GameActionV3["type"]>([
    "reservation_pass",
    "throw",
    "hochzeit",
    "armut",
    "solo",
  ]),
  poverty_acceptance: new Set<GameActionV3["type"]>([
    "poverty_accept",
    "poverty_reject",
  ]),
  poverty_exchange: new Set<GameActionV3["type"]>([
    "poverty_offer",
    "poverty_return",
  ]),
  play: new Set<GameActionV3["type"]>([
    "play_card",
    "meta_pass",
    "announce",
    "declare_schweine",
    "declare_superschweine",
  ]),
};

const VALID_ANNOUNCEMENTS: ReadonlySet<string> = new Set([
  "re",
  "kontra",
  "no_90",
  "no_60",
  "no_30",
  "schwarz",
]);

/**
 * Result returned by an injected phase handler (`PhaseHandlerV3.apply`).
 *
 * Kernel bookkeeping contract:
 * - Phase handlers must NOT mutate the input `state`.
 * - Phase handlers return the delta `publicEvents` and optional per-seat `privateEvents`
 *   produced by this transition.
 * - The kernel owns incrementing `step` (`state.step + 1`), appending `publicEvents`
 *   to `publicEventLog`, appending `privateEvents` to `privateEventLog`, validating
 *   bound rules & hand invariants, and deep-freezing the resulting state.
 */
export type PhaseHandlerResultV3 =
  | {
      readonly accepted: true;
      readonly nextState: AuthoritativeHandStateV3;
      readonly publicEvents: readonly PublicGameEvent[];
      readonly privateEvents?: Readonly<
        Partial<Record<Seat, readonly PrivateGameEvent[]>>
      >;
    }
  | {
      readonly accepted: false;
      readonly reason: IllegalActionReason;
      readonly detail?: string;
    };

export interface PhaseHandlerV3 {
  readonly phase: ActiveGamePhaseV3;
  legalActions(state: AuthoritativeHandStateV3): readonly LegalActionV3[];
  apply(
    state: AuthoritativeHandStateV3,
    seat: Seat,
    action: GameActionV3,
  ): PhaseHandlerResultV3;
}

export type PhaseHandlerRegistryV3 = Readonly<
  Partial<Record<ActiveGamePhaseV3, PhaseHandlerV3>>
>;

export type HandTransitionResultV3 =
  | {
      readonly accepted: true;
      readonly state: AuthoritativeHandStateV3;
      readonly publicEvents: readonly PublicGameEvent[];
      readonly privateEvents: Readonly<
        Partial<Record<Seat, readonly PrivateGameEvent[]>>
      >;
    }
  | {
      readonly accepted: false;
      readonly state: AuthoritativeHandStateV3;
      readonly reason: IllegalActionReason;
      readonly detail?: string;
    };

export interface TransitionHandOptions {
  readonly invariantLevel?: InvariantLevel;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function validateActionKeys(
  action: Record<string, unknown>,
  allowedKeys: readonly string[],
  actionType: GameActionV3["type"],
): string | null {
  if (Object.getOwnPropertySymbols(action).length > 0) {
    return `Action "${actionType}" cannot contain symbol keys`;
  }
  const keys = Object.keys(action);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i]!;
    if (!allowedKeys.includes(key)) {
      return `Action "${actionType}" contains unexpected property "${key}"`;
    }
  }
  return null;
}

function validateActionShape(action: unknown):
  | { readonly ok: true; readonly action: GameActionV3 }
  | {
      readonly ok: false;
      readonly reason: "malformed_action" | "unknown_action";
      readonly detail: string;
    } {
  if (!isPlainObject(action)) {
    return {
      ok: false,
      reason: "malformed_action",
      detail: "Action must be a non-null plain object",
    };
  }

  const rawType = action.type;
  if (typeof rawType !== "string" || rawType.length === 0) {
    return {
      ok: false,
      reason: "malformed_action",
      detail: "Action must have a non-empty string 'type' field",
    };
  }

  if (!KNOWN_ACTION_TYPES.has(rawType as GameActionV3["type"])) {
    return {
      ok: false,
      reason: "unknown_action",
      detail: `Unknown action type "${rawType}"`,
    };
  }

  const actionType = rawType as GameActionV3["type"];

  switch (actionType) {
    case "solo": {
      const keyError = validateActionKeys(
        action,
        ["type", "family"],
        actionType,
      );
      if (keyError !== null) {
        return { ok: false, reason: "malformed_action", detail: keyError };
      }
      if (typeof action.family !== "string" || action.family.length === 0) {
        return {
          ok: false,
          reason: "malformed_action",
          detail: 'Action "solo" requires a non-empty string "family" field',
        };
      }
      return {
        ok: true,
        action: { type: "solo", family: action.family },
      };
    }
    case "poverty_offer":
    case "poverty_return": {
      const keyError = validateActionKeys(
        action,
        ["type", "cards"],
        actionType,
      );
      if (keyError !== null) {
        return { ok: false, reason: "malformed_action", detail: keyError };
      }
      if (
        !Array.isArray(action.cards) ||
        !action.cards.every(
          (c): c is string => typeof c === "string" && c.length > 0,
        )
      ) {
        return {
          ok: false,
          reason: "malformed_action",
          detail: `Action "${actionType}" requires a "cards" array of non-empty card ID strings`,
        };
      }
      return {
        ok: true,
        action: { type: actionType, cards: [...action.cards] },
      };
    }
    case "announce": {
      const keyError = validateActionKeys(
        action,
        ["type", "announcement"],
        actionType,
      );
      if (keyError !== null) {
        return { ok: false, reason: "malformed_action", detail: keyError };
      }
      if (
        typeof action.announcement !== "string" ||
        !VALID_ANNOUNCEMENTS.has(action.announcement)
      ) {
        return {
          ok: false,
          reason: "malformed_action",
          detail: `Action "announce" has invalid announcement "${String(action.announcement)}"`,
        };
      }
      return {
        ok: true,
        action: {
          type: "announce",
          announcement: action.announcement as
            | "re"
            | "kontra"
            | "no_90"
            | "no_60"
            | "no_30"
            | "schwarz",
        },
      };
    }
    case "play_card": {
      const keyError = validateActionKeys(action, ["type", "card"], actionType);
      if (keyError !== null) {
        return { ok: false, reason: "malformed_action", detail: keyError };
      }
      if (typeof action.card !== "string" || action.card.length === 0) {
        return {
          ok: false,
          reason: "malformed_action",
          detail: 'Action "play_card" requires a non-empty string "card" field',
        };
      }
      return {
        ok: true,
        action: { type: "play_card", card: action.card },
      };
    }
    case "reservation_pass":
    case "throw":
    case "hochzeit":
    case "armut":
    case "poverty_accept":
    case "poverty_reject":
    case "meta_pass":
    case "declare_schweine":
    case "declare_superschweine": {
      const keyError = validateActionKeys(action, ["type"], actionType);
      if (keyError !== null) {
        return { ok: false, reason: "malformed_action", detail: keyError };
      }
      return {
        ok: true,
        action: { type: actionType },
      };
    }
  }
}

function assertBoundDefinitionUnchanged(
  before: AuthoritativeHandStateV3,
  after: AuthoritativeHandStateV3,
  level: InvariantLevel,
): void {
  const violations: InvariantViolation[] = [];

  if (after.definition.engineSchema !== before.definition.engineSchema) {
    violations.push({
      code: "definition_schema_mutated",
      message: "Hand definition engineSchema cannot change during a hand",
    });
  }
  if (after.definition.rulesetId !== before.definition.rulesetId) {
    violations.push({
      code: "ruleset_id_mutated",
      message: `rulesetId cannot change during a hand ("${before.definition.rulesetId}" -> "${after.definition.rulesetId}")`,
    });
  }
  if (after.definition.rulesetHash !== before.definition.rulesetHash) {
    violations.push({
      code: "ruleset_hash_mutated",
      message: `rulesetHash cannot change during a hand ("${before.definition.rulesetHash}" -> "${after.definition.rulesetHash}")`,
    });
  }
  if (after.definition.rules.hash !== before.definition.rules.hash) {
    violations.push({
      code: "compiled_rules_mutated",
      message: `Compiled rules hash cannot change during a hand ("${before.definition.rules.hash}" -> "${after.definition.rules.hash}")`,
    });
  }
  if (after.definition.seed !== before.definition.seed) {
    violations.push({
      code: "definition_seed_mutated",
      message: "Hand seed cannot change during a hand",
    });
  }
  if (after.definition.dealer !== before.definition.dealer) {
    violations.push({
      code: "definition_dealer_mutated",
      message: "Hand dealer cannot change during a hand",
    });
  }

  if (violations.length > 0) {
    throw new HandInvariantError(violations, level);
  }
}

function reject(
  state: AuthoritativeHandStateV3,
  reason: IllegalActionReason,
  detail?: string,
): HandTransitionResultV3 {
  if (detail !== undefined) {
    return Object.freeze({
      accepted: false as const,
      state,
      reason,
      detail,
    });
  }
  return Object.freeze({
    accepted: false as const,
    state,
    reason,
  });
}

/**
 * Atomic transition kernel for a single Doppelkopf V3 hand.
 *
 * - Rejections never mutate `state` and preserve its canonical hash.
 * - Accepted transitions verify bound-rules immutability, increment `step`,
 *   append public/private event deltas, assert invariants, and deep-freeze
 *   the returned state so branches are isolated.
 * - If no handler is registered for an active phase, the transition is rejected
 *   with `"wrong_phase"`.
 */
export function transitionHand(
  state: AuthoritativeHandStateV3,
  seat: Seat,
  action: unknown,
  registry: PhaseHandlerRegistryV3,
  options?: TransitionHandOptions,
): HandTransitionResultV3 {
  const invariantLevel: InvariantLevel =
    options?.invariantLevel ?? "development";

  if (state.phase === "completed") {
    return reject(
      state,
      "wrong_phase",
      "Cannot apply actions to a completed hand",
    );
  }

  if (!isValidSeat(seat) || seat !== state.activeSeat) {
    return reject(
      state,
      "wrong_seat",
      `Expected activeSeat ${String(state.activeSeat)}, got ${String(seat)}`,
    );
  }

  const parsedAction = validateActionShape(action);
  if (!parsedAction.ok) {
    return reject(state, parsedAction.reason, parsedAction.detail);
  }

  const allowedForPhase = PHASE_ALLOWED_ACTION_TYPES[state.phase];
  if (!allowedForPhase.has(parsedAction.action.type)) {
    return reject(
      state,
      "wrong_phase",
      `Action "${parsedAction.action.type}" is not allowed in phase "${state.phase}"`,
    );
  }

  const handler = registry[state.phase];
  if (!handler) {
    return reject(
      state,
      "wrong_phase",
      `No phase handler registered for phase "${state.phase}"`,
    );
  }

  const handlerResult = handler.apply(state, seat, parsedAction.action);
  if (!handlerResult.accepted) {
    return reject(state, handlerResult.reason, handlerResult.detail);
  }

  assertBoundDefinitionUnchanged(
    state,
    handlerResult.nextState,
    invariantLevel,
  );

  const deltaPublicEvents: PublicGameEvent[] = [...handlerResult.publicEvents];
  const deltaPrivateEvents: Partial<Record<Seat, readonly PrivateGameEvent[]>> =
    {};

  const mergedPrivateEventLog: Record<Seat, readonly PrivateGameEvent[]> = {
    0: [...state.privateEventLog[0]],
    1: [...state.privateEventLog[1]],
    2: [...state.privateEventLog[2]],
    3: [...state.privateEventLog[3]],
  };

  if (handlerResult.privateEvents !== undefined) {
    for (const s of SEATS) {
      const seatEvents = handlerResult.privateEvents[s];
      if (seatEvents !== undefined && seatEvents.length > 0) {
        const copied = [...seatEvents];
        deltaPrivateEvents[s] = copied;
        mergedPrivateEventLog[s] = [...mergedPrivateEventLog[s], ...copied];
      }
    }
  }

  const finalNextState: AuthoritativeHandStateV3 = {
    ...handlerResult.nextState,
    step: state.step + 1,
    publicEventLog: [...state.publicEventLog, ...deltaPublicEvents],
    privateEventLog: mergedPrivateEventLog,
  };

  assertHandInvariants(finalNextState, invariantLevel);

  if (invariantLevel === "development") {
    return deepFreeze<HandTransitionResultV3>({
      accepted: true,
      state: finalNextState,
      publicEvents: deltaPublicEvents,
      privateEvents: deltaPrivateEvents,
    });
  }

  for (const ev of deltaPublicEvents) {
    Object.freeze(ev);
    if ("cards" in ev && Array.isArray(ev.cards)) {
      Object.freeze(ev.cards);
    }
  }
  for (const s of SEATS) {
    const privList = deltaPrivateEvents[s];
    if (privList) {
      for (const ev of privList) {
        Object.freeze(ev);
        if ("cards" in ev && Array.isArray(ev.cards)) {
          Object.freeze(ev.cards);
        }
      }
      Object.freeze(privList);
    }
  }

  return Object.freeze({
    accepted: true as const,
    state: Object.freeze(finalNextState),
    publicEvents: Object.freeze(deltaPublicEvents),
    privateEvents: Object.freeze(deltaPrivateEvents),
  });
}

export function legalActionsForHand(
  state: AuthoritativeHandStateV3,
  registry: PhaseHandlerRegistryV3,
): readonly LegalActionV3[] {
  if (state.phase === "completed") {
    return Object.freeze([]);
  }
  const handler = registry[state.phase];
  if (!handler) {
    return Object.freeze([]);
  }
  return handler.legalActions(state);
}
