import { canonicalSortCards } from "../../codec";
import {
  createDeck,
  dealHands,
  openingSeatForDealer,
  seatOrderFrom,
  SEATS,
  type DealResult,
  type PhysicalCardId,
} from "../../prng";
import {
  COMPILED_RULESET_SCHEMA,
  deepFreeze,
  type CompiledRulesetV3,
} from "../../rules";
import type { GameDefinition, Seat } from "../contracts/core";
import type { PrivateGameEvent, PublicGameEvent } from "../contracts/events";
import type { PartyState } from "../contracts/state";
import {
  assertHandInvariants,
  isValidSeat,
  type InvariantLevel,
} from "./invariants";
import type { AuthoritativeHandStateV3 } from "./state";

const CLUB_QUEEN_0: PhysicalCardId = "CQ#0";
const CLUB_QUEEN_1: PhysicalCardId = "CQ#1";

export interface CreateGameDefinitionOptions {
  readonly rules: CompiledRulesetV3;
  readonly seed: number;
  readonly dealer: Seat;
}

export interface CreateInitialHandStateOptions {
  readonly rules: CompiledRulesetV3;
  readonly seed: number;
  readonly dealer: Seat;
  readonly dealOverride?: DealResult;
  readonly invariantLevel?: InvariantLevel;
}

export interface InitialHandResultV3 {
  readonly state: AuthoritativeHandStateV3;
  readonly publicEvents: readonly PublicGameEvent[];
  readonly privateEvents: Readonly<Record<Seat, readonly PrivateGameEvent[]>>;
}

export function createGameDefinition(
  options: CreateGameDefinitionOptions,
): GameDefinition {
  const { rules, seed, dealer } = options;

  if (
    typeof rules !== "object" ||
    rules === null ||
    rules.schema !== COMPILED_RULESET_SCHEMA
  ) {
    throw new TypeError(
      `Invalid compiled ruleset: expected schema "${COMPILED_RULESET_SCHEMA}"`,
    );
  }

  if (typeof rules.id !== "string" || rules.id.length === 0) {
    throw new TypeError("Invalid compiled ruleset: missing non-empty id");
  }

  if (typeof rules.hash !== "string" || rules.hash.length === 0) {
    throw new TypeError("Invalid compiled ruleset: missing non-empty hash");
  }

  if (typeof seed !== "number" || !Number.isInteger(seed)) {
    throw new RangeError(
      `Invalid seed: expected finite integer, got ${String(seed)}`,
    );
  }

  if (!isValidSeat(dealer)) {
    throw new RangeError(
      `Invalid dealer: expected 0, 1, 2, or 3, got ${String(dealer)}`,
    );
  }

  return deepFreeze<GameDefinition>({
    engineSchema: "doko-engine-v3",
    rulesetId: rules.id,
    rulesetHash: rules.hash,
    rules,
    seed,
    dealer,
  });
}

function validateDealOverride(
  deal: DealResult,
  rules: CompiledRulesetV3,
  dealer: Seat,
): void {
  if (deal.deckSize !== rules.spec.deckSize) {
    throw new RangeError(
      `dealOverride.deckSize (${deal.deckSize}) does not match rules.spec.deckSize (${rules.spec.deckSize})`,
    );
  }
  if (deal.dealer !== dealer) {
    throw new RangeError(
      `dealOverride.dealer (${deal.dealer}) does not match dealer (${dealer})`,
    );
  }
  const expectedOpeningSeat = openingSeatForDealer(dealer);
  if (deal.openingSeat !== expectedOpeningSeat) {
    throw new RangeError(
      `dealOverride.openingSeat (${deal.openingSeat}) does not match expected opening seat (${expectedOpeningSeat})`,
    );
  }

  const expectedHandSize = rules.derived.cardsPerSeat;
  const expectedDeck = new Set<string>(createDeck(rules.spec.deckSize));
  const seen = new Set<string>();

  for (const seat of SEATS) {
    const hand = deal.hands[seat];
    if (!Array.isArray(hand) || hand.length !== expectedHandSize) {
      throw new RangeError(
        `dealOverride.hands[${seat}] must contain exactly ${expectedHandSize} cards`,
      );
    }
    for (const card of hand) {
      if (!expectedDeck.has(card)) {
        throw new RangeError(
          `dealOverride.hands[${seat}] contains invalid card "${String(card)}" for ${rules.spec.deckSize}-card deck`,
        );
      }
      if (seen.has(card)) {
        throw new RangeError(
          `dealOverride contains duplicate physical card "${card}"`,
        );
      }
      seen.add(card);
    }
  }
}

function computeBaselineParties(
  hands: Readonly<Record<Seat, readonly PhysicalCardId[]>>,
): PartyState {
  const re: Seat[] = [];
  const kontra: Seat[] = [];

  for (const seat of SEATS) {
    const hand = hands[seat];
    const hasClubQueen =
      hand.includes(CLUB_QUEEN_0) || hand.includes(CLUB_QUEEN_1);
    if (hasClubQueen) {
      re.push(seat);
    } else {
      kontra.push(seat);
    }
  }

  return {
    type: "resolved",
    re,
    kontra,
  };
}

export function createInitialHandState(
  options: CreateInitialHandStateOptions,
): InitialHandResultV3 {
  const {
    rules,
    seed,
    dealer,
    dealOverride,
    invariantLevel = "development",
  } = options;

  const definition = createGameDefinition({ rules, seed, dealer });

  const deal: DealResult =
    dealOverride !== undefined
      ? (validateDealOverride(dealOverride, rules, dealer), dealOverride)
      : dealHands({
          seed,
          dealer,
          deckSize: rules.spec.deckSize,
        });

  const sortedHands: Record<Seat, readonly PhysicalCardId[]> = {
    0: canonicalSortCards(deal.hands[0]) as PhysicalCardId[],
    1: canonicalSortCards(deal.hands[1]) as PhysicalCardId[],
    2: canonicalSortCards(deal.hands[2]) as PhysicalCardId[],
    3: canonicalSortCards(deal.hands[3]) as PhysicalCardId[],
  };

  const initialHands: Record<Seat, readonly PhysicalCardId[]> = {
    0: [...sortedHands[0]],
    1: [...sortedHands[1]],
    2: [...sortedHands[2]],
    3: [...sortedHands[3]],
  };

  const openingSeat = deal.openingSeat;
  const parties = computeBaselineParties(sortedHands);

  const publicEvents: readonly PublicGameEvent[] = [
    { type: "phase_changed", phase: "reservations" },
  ];

  const privateEvents: Record<Seat, readonly PrivateGameEvent[]> = {
    0: [{ type: "cards_dealt", cards: [...sortedHands[0]] }],
    1: [{ type: "cards_dealt", cards: [...sortedHands[1]] }],
    2: [{ type: "cards_dealt", cards: [...sortedHands[2]] }],
    3: [{ type: "cards_dealt", cards: [...sortedHands[3]] }],
  };

  const state: AuthoritativeHandStateV3 = deepFreeze<AuthoritativeHandStateV3>({
    definition,
    phase: "reservations",
    activeSeat: openingSeat,
    parties,
    tricks: [],
    step: 0,
    openingSeat,
    hands: sortedHands,
    initialHands,
    contract: null,
    currentTrick: null,
    reservations: {
      order: seatOrderFrom(openingSeat),
      decisions: [],
      resolvedWinnerSeat: null,
      resolvedKind: null,
    },
    poverty: {
      armutSeat: null,
      partnerSeat: null,
      candidateOrder: [],
      rejectedSeats: [],
      offeredCards: [],
      returnedCards: [],
      trumpCountOffered: 0,
      exchangeStage: "none",
    },
    hochzeit: {
      hochzeitSeat: null,
      clarified: false,
      clarificationTrickIndex: null,
      partnerSeat: null,
      silentSolo: false,
    },
    announcements: {
      re: [],
      kontra: [],
      passedMetaSeats: [],
    },
    promotions: {
      schweineSeat: null,
      schweineActive: false,
      superschweineSeat: null,
      superschweineActive: false,
    },
    publicVoidSuits: {
      0: [],
      1: [],
      2: [],
      3: [],
    },
    publicEventLog: [...publicEvents],
    privateEventLog: {
      0: [...privateEvents[0]],
      1: [...privateEvents[1]],
      2: [...privateEvents[2]],
      3: [...privateEvents[3]],
    },
    outcome: null,
    finalPrng: deal.finalPrng,
  });

  assertHandInvariants(state, invariantLevel);

  return deepFreeze<InitialHandResultV3>({
    state,
    publicEvents,
    privateEvents,
  });
}
