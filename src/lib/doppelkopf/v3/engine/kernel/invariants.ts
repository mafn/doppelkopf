import { createDeck, SEATS, type PhysicalCardId } from "../../prng";
import { COMPILED_RULESET_SCHEMA } from "../../rules";
import type { Seat } from "../contracts/core";
import type { GamePhaseV3 } from "../contracts/state";
import type { AuthoritativeHandStateV3 } from "./state";

export type InvariantLevel = "development" | "production";

export interface InvariantViolation {
  readonly code: string;
  readonly message: string;
}

const VALID_PHASES: ReadonlySet<string> = new Set<GamePhaseV3>([
  "reservations",
  "poverty_acceptance",
  "poverty_exchange",
  "play",
  "completed",
]);

export function isValidSeat(value: unknown): value is Seat {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

export class HandInvariantError extends Error {
  readonly violations: readonly InvariantViolation[];
  readonly level: InvariantLevel;

  constructor(
    violations: readonly InvariantViolation[],
    level: InvariantLevel,
    message?: string,
  ) {
    const summary =
      message ??
      `Hand invariant violation (${level}): ${violations
        .map((v) => `[${v.code}] ${v.message}`)
        .join("; ")}`;
    super(summary);
    this.name = "HandInvariantError";
    this.violations = Object.freeze([...violations]);
    this.level = level;
  }
}

function collectActiveCards(state: AuthoritativeHandStateV3): {
  readonly cards: PhysicalCardId[];
  readonly validHands: boolean;
} {
  const cards: PhysicalCardId[] = [];
  let validHands = true;

  for (const seat of SEATS) {
    const hand = state.hands[seat];
    if (!Array.isArray(hand)) {
      validHands = false;
      continue;
    }
    for (let i = 0; i < hand.length; i += 1) {
      cards.push(hand[i]!);
    }
  }

  if (Array.isArray(state.tricks)) {
    for (let i = 0; i < state.tricks.length; i += 1) {
      const trick = state.tricks[i]!;
      if (Array.isArray(trick.plays)) {
        for (let j = 0; j < trick.plays.length; j += 1) {
          cards.push(trick.plays[j]!.card);
        }
      }
    }
  }

  if (state.currentTrick !== null && Array.isArray(state.currentTrick.plays)) {
    for (let i = 0; i < state.currentTrick.plays.length; i += 1) {
      cards.push(state.currentTrick.plays[i]!.card);
    }
  }

  if (
    state.poverty.exchangeStage === "awaiting_acceptance" &&
    Array.isArray(state.poverty.offeredCards)
  ) {
    for (let i = 0; i < state.poverty.offeredCards.length; i += 1) {
      cards.push(state.poverty.offeredCards[i]!);
    }
  }

  return { cards, validHands };
}

function validateDeckExactness(
  cards: readonly PhysicalCardId[],
  expectedDeck: readonly PhysicalCardId[],
  label: string,
  violations: InvariantViolation[],
): void {
  const expectedSet = new Set<string>(expectedDeck);
  const seen = new Set<string>();
  const duplicates: string[] = [];
  const unknown: string[] = [];

  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i]!;
    if (!expectedSet.has(card)) {
      unknown.push(String(card));
      continue;
    }
    if (seen.has(card)) {
      duplicates.push(card);
    } else {
      seen.add(card);
    }
  }

  if (unknown.length > 0) {
    violations.push({
      code: `${label}_unknown_cards`,
      message: `${label} contains card(s) not in the ${expectedDeck.length}-card deck: ${unknown.join(", ")}`,
    });
  }

  if (duplicates.length > 0) {
    violations.push({
      code: `${label}_duplicate_cards`,
      message: `${label} contains duplicate physical card(s): ${duplicates.join(", ")}`,
    });
  }

  if (seen.size !== expectedDeck.length) {
    const missing: string[] = [];
    for (let i = 0; i < expectedDeck.length; i += 1) {
      const card = expectedDeck[i]!;
      if (!seen.has(card)) {
        missing.push(card);
      }
    }
    violations.push({
      code: `${label}_missing_cards`,
      message: `${label} is missing ${missing.length} physical card(s): ${missing.slice(0, 6).join(", ")}${missing.length > 6 ? "..." : ""}`,
    });
  }
}

export function validateHandInvariants(
  state: AuthoritativeHandStateV3,
  level: InvariantLevel = "development",
): readonly InvariantViolation[] {
  const violations: InvariantViolation[] = [];

  // --- Production (fast essential) checks ---
  if (state.definition.engineSchema !== "doko-engine-v3") {
    violations.push({
      code: "invalid_engine_schema",
      message: `Expected engineSchema "doko-engine-v3", got "${String(state.definition.engineSchema)}"`,
    });
  }

  if (state.definition.rules.schema !== COMPILED_RULESET_SCHEMA) {
    violations.push({
      code: "invalid_ruleset_schema",
      message: `Expected rules.schema "${COMPILED_RULESET_SCHEMA}", got "${String(state.definition.rules.schema)}"`,
    });
  }

  if (state.definition.rulesetHash !== state.definition.rules.hash) {
    violations.push({
      code: "ruleset_hash_mismatch",
      message: `definition.rulesetHash ("${state.definition.rulesetHash}") does not match definition.rules.hash ("${state.definition.rules.hash}")`,
    });
  }

  if (state.definition.rulesetId !== state.definition.rules.id) {
    violations.push({
      code: "ruleset_id_mismatch",
      message: `definition.rulesetId ("${state.definition.rulesetId}") does not match definition.rules.id ("${state.definition.rules.id}")`,
    });
  }

  if (!VALID_PHASES.has(state.phase)) {
    violations.push({
      code: "invalid_phase",
      message: `Unknown phase "${String(state.phase)}"`,
    });
  }

  if (state.phase === "completed") {
    if (state.activeSeat !== null) {
      violations.push({
        code: "completed_active_seat",
        message: `Completed hand must have activeSeat === null, got ${String(state.activeSeat)}`,
      });
    }
    if (state.outcome === null) {
      violations.push({
        code: "completed_missing_outcome",
        message: "Completed hand must have a non-null outcome",
      });
    }
  } else {
    if (!isValidSeat(state.activeSeat)) {
      violations.push({
        code: "active_invalid_seat",
        message: `Active phase "${state.phase}" must nominate a valid activeSeat (0..3), got ${String(state.activeSeat)}`,
      });
    }
    if (state.outcome !== null) {
      violations.push({
        code: "active_unexpected_outcome",
        message: `Non-completed phase "${state.phase}" must have outcome === null`,
      });
    }
  }

  const deckSize = state.definition.rules.spec.deckSize;
  const { cards: activeCards, validHands } = collectActiveCards(state);

  if (!validHands) {
    violations.push({
      code: "invalid_hands_structure",
      message: "Every seat (0..3) must have an array of cards in state.hands",
    });
  }

  if (activeCards.length !== deckSize) {
    violations.push({
      code: "card_conservation_count",
      message: `Expected ${deckSize} total cards across hands, tricks, currentTrick, and in-flight poverty offer, found ${activeCards.length}`,
    });
  }

  if (level === "production") {
    return Object.freeze(violations);
  }

  // --- Development (deep structural) checks ---
  const expectedDeck = createDeck(deckSize);
  validateDeckExactness(activeCards, expectedDeck, "active_cards", violations);

  // Initial hands integrity
  const initialCards: PhysicalCardId[] = [];
  const expectedHandSize = state.definition.rules.derived.cardsPerSeat;
  for (const seat of SEATS) {
    const initialHand = state.initialHands[seat];
    if (!Array.isArray(initialHand)) {
      violations.push({
        code: "invalid_initial_hands_structure",
        message: `Seat ${seat} is missing an array in state.initialHands`,
      });
      continue;
    }
    if (initialHand.length !== expectedHandSize) {
      violations.push({
        code: "initial_hand_size_mismatch",
        message: `Seat ${seat} initialHands length ${initialHand.length} !== expected ${expectedHandSize}`,
      });
    }
    for (let i = 0; i < initialHand.length; i += 1) {
      initialCards.push(initialHand[i]!);
    }
  }
  validateDeckExactness(
    initialCards,
    expectedDeck,
    "initial_hands",
    violations,
  );

  if (!Number.isInteger(state.step) || state.step < 0) {
    violations.push({
      code: "invalid_step",
      message: `step must be a non-negative integer, got ${String(state.step)}`,
    });
  }

  if (!isValidSeat(state.openingSeat)) {
    violations.push({
      code: "invalid_opening_seat",
      message: `openingSeat must be a valid seat (0..3), got ${String(state.openingSeat)}`,
    });
  }

  if (!isValidSeat(state.definition.dealer)) {
    violations.push({
      code: "invalid_dealer",
      message: `definition.dealer must be a valid seat (0..3), got ${String(state.definition.dealer)}`,
    });
  }

  const maxTricks = state.definition.rules.derived.tricksPerHand;
  if (state.tricks.length > maxTricks) {
    violations.push({
      code: "tricks_exceed_max",
      message: `tricks.length (${state.tricks.length}) exceeds tricksPerHand (${maxTricks})`,
    });
  }

  // Parties seat integrity
  if (state.parties.type === "resolved") {
    const seenSeats = new Set<number>();
    const allPartySeats = [...state.parties.re, ...state.parties.kontra];
    let partyValid = allPartySeats.length === 4;
    for (const s of allPartySeats) {
      if (!isValidSeat(s) || seenSeats.has(s)) {
        partyValid = false;
      } else {
        seenSeats.add(s);
      }
    }
    if (!partyValid || seenSeats.size !== 4) {
      violations.push({
        code: "invalid_resolved_parties",
        message: `Resolved parties must partition seats 0..3 with 4 distinct seats (re=[${state.parties.re.join(",")}], kontra=[${state.parties.kontra.join(",")}])`,
      });
    }
    if (state.parties.soloSeat !== undefined) {
      if (
        !isValidSeat(state.parties.soloSeat) ||
        !state.parties.re.includes(state.parties.soloSeat)
      ) {
        violations.push({
          code: "invalid_solo_seat",
          message: `soloSeat (${String(state.parties.soloSeat)}) must be a valid seat included in parties.re`,
        });
      }
    }
  } else if (state.parties.type === "contingent") {
    if (!isValidSeat(state.parties.hochzeitSeat)) {
      violations.push({
        code: "invalid_contingent_hochzeit_seat",
        message: `Contingent party hochzeitSeat must be a valid seat (0..3), got ${String(state.parties.hochzeitSeat)}`,
      });
    }
  } else {
    violations.push({
      code: "invalid_party_type",
      message: `Unknown party state type`,
    });
  }

  // Settled outcome zero-sum utility check
  if (state.outcome !== null && state.outcome.type === "settled") {
    let sum = 0;
    let allFinite = true;
    for (const seat of SEATS) {
      const value = state.outcome.utility[seat];
      if (typeof value !== "number" || !Number.isFinite(value)) {
        allFinite = false;
      } else {
        sum += value;
      }
    }
    if (!allFinite) {
      violations.push({
        code: "invalid_settlement_utility",
        message:
          "Settled outcome utility must contain finite numbers for all 4 seats",
      });
    } else if (sum !== 0) {
      violations.push({
        code: "non_zero_sum_utility",
        message: `Settled outcome utility must sum to 0, got ${sum}`,
      });
    }
  }

  return Object.freeze(violations);
}

export function assertHandInvariants(
  state: AuthoritativeHandStateV3,
  level: InvariantLevel = "development",
): void {
  const violations = validateHandInvariants(state, level);
  if (violations.length > 0) {
    throw new HandInvariantError(violations, level);
  }
}
