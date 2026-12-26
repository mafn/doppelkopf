import { isTrump, type CardMechanicsContextV3 } from "../cards";
import {
  canonicalSortActions,
  canonicalSortCards,
  compareCodeUnits,
} from "../codec";
import type { GameActionV3, LegalActionV3 } from "../engine/contracts/actions";
import type {
  CardId,
  IllegalActionReason,
  Seat,
} from "../engine/contracts/core";
import type {
  PrivateGameEvent,
  PublicGameEvent,
} from "../engine/contracts/events";
import type { PartyState } from "../engine/contracts/state";
import type {
  AuthoritativeHandStateV3,
  PhaseHandlerResultV3,
  PhaseHandlerV3,
} from "../engine/kernel";
import {
  SEATS,
  cardTypeOf,
  isCardTypeId,
  isPhysicalCardId,
  type CardTypeId,
  type PhysicalCardId,
} from "../prng";

const CLUB_QUEEN_0: PhysicalCardId = "CQ#0";
const CLUB_QUEEN_1: PhysicalCardId = "CQ#1";

function getNormalPlayTrumpContext(
  state: AuthoritativeHandStateV3,
): CardMechanicsContextV3 {
  return {
    contract: { type: "normal" },
    trumpConfig: state.definition.rules.derived.trumpConfig,
    schweineActive: false,
    superschweineActive: false,
    isFinalTrick: false,
  };
}

function getNormalPlayTrumpsInHand(
  hand: readonly PhysicalCardId[],
  state: AuthoritativeHandStateV3,
): readonly PhysicalCardId[] {
  const ctx = getNormalPlayTrumpContext(state);
  return hand.filter((card) => isTrump(card, ctx));
}

function computeForcedNormalPartiesAndHochzeit(
  state: AuthoritativeHandStateV3,
  hands: Readonly<Record<Seat, readonly PhysicalCardId[]>>,
): {
  readonly parties: PartyState;
  readonly hochzeit: AuthoritativeHandStateV3["hochzeit"];
} {
  const re: Seat[] = [];
  const kontra: Seat[] = [];
  let doubleCqSeat: Seat | null = null;

  for (const seat of SEATS) {
    const hand = hands[seat];
    const has0 = hand.includes(CLUB_QUEEN_0);
    const has1 = hand.includes(CLUB_QUEEN_1);
    if (has0 && has1) {
      doubleCqSeat = seat;
    }
    if (has0 || has1) {
      re.push(seat);
    } else {
      kontra.push(seat);
    }
  }

  if (doubleCqSeat !== null) {
    const parties: PartyState = {
      type: "resolved",
      re: [doubleCqSeat],
      kontra: SEATS.filter((s) => s !== doubleCqSeat),
      soloSeat: doubleCqSeat,
    };
    const hochzeit = state.definition.rules.spec.hochzeit.silentSoloEnabled
      ? {
          ...state.hochzeit,
          hochzeitSeat: doubleCqSeat,
          clarified: true,
          clarificationTrickIndex: null,
          partnerSeat: null,
          silentSolo: true,
        }
      : state.hochzeit;
    return { parties, hochzeit };
  }

  return {
    parties: {
      type: "resolved",
      re,
      kontra,
    },
    hochzeit: state.hochzeit,
  };
}

function rejectAction(
  reason: IllegalActionReason,
  detail: string,
): PhaseHandlerResultV3 {
  return {
    accepted: false,
    reason,
    detail,
  };
}

type CardResolutionResult =
  | {
      readonly ok: true;
      readonly selectedPhysical: readonly PhysicalCardId[];
      readonly remainingHand: readonly PhysicalCardId[];
    }
  | {
      readonly ok: false;
      readonly reason: IllegalActionReason;
      readonly detail: string;
    };

/**
 * Deterministically resolves a list of card identifiers (`PhysicalCardId` and/or
 * canonical `CardTypeId`) against `hand`.
 *
 * Physical IDs are matched first so mixed inputs cannot prematurely consume an
 * explicitly requested copy. CardTypeIds then deterministically pick the lowest
 * available physical copy (`#0` before `#1`) in canonical card order.
 * Valid requests then use the canonical copies of their card-type multiset,
 * so the same exchange can be replayed using its canonical action ID.
 */
function resolveCardsFromHand(
  hand: readonly PhysicalCardId[],
  requestedCards: readonly CardId[],
  expectedCount: number,
  actionLabel: string,
): CardResolutionResult {
  if (requestedCards.length !== expectedCount) {
    return {
      ok: false,
      reason: "rule_violation",
      detail: `${actionLabel} requires exactly ${expectedCount} card(s), got ${requestedCards.length}`,
    };
  }

  const sortedHand = canonicalSortCards(hand) as PhysicalCardId[];
  const requestedPhysical: PhysicalCardId[] = [];
  const requestedTypes: CardTypeId[] = [];

  for (const card of requestedCards) {
    if (isPhysicalCardId(card)) {
      requestedPhysical.push(card);
    } else if (isCardTypeId(card)) {
      requestedTypes.push(card);
    } else {
      return {
        ok: false,
        reason: "malformed_action",
        detail: `${actionLabel} contains invalid card identifier "${card}"`,
      };
    }
  }

  const available = new Set<PhysicalCardId>(sortedHand);
  const selected: PhysicalCardId[] = [];

  for (const phys of requestedPhysical) {
    if (!available.has(phys)) {
      return {
        ok: false,
        reason: "rule_violation",
        detail: `${actionLabel} references unavailable or duplicate physical card "${phys}"`,
      };
    }
    available.delete(phys);
    selected.push(phys);
  }

  for (const cardType of requestedTypes) {
    let matched: PhysicalCardId | null = null;
    for (const candidate of sortedHand) {
      if (available.has(candidate) && cardTypeOf(candidate) === cardType) {
        matched = candidate;
        break;
      }
    }
    if (matched === null) {
      return {
        ok: false,
        reason: "rule_violation",
        detail: `${actionLabel} requires card type "${cardType}" which is not available in sufficient multiplicity`,
      };
    }
    available.delete(matched);
    selected.push(matched);
  }

  const canonicalCopies = new Set(sortedHand);
  const canonicalSelection = selected.map((card) => {
    const type = cardTypeOf(card);
    const canonical = sortedHand.find(
      (copy) => canonicalCopies.has(copy) && cardTypeOf(copy) === type,
    )!;
    canonicalCopies.delete(canonical);
    return canonical;
  });
  const selectedPhysical = canonicalSortCards(
    canonicalSelection,
  ) as PhysicalCardId[];
  const selectedSet = new Set<PhysicalCardId>(selectedPhysical);
  const remainingHand = canonicalSortCards(
    sortedHand.filter((card) => !selectedSet.has(card)),
  ) as PhysicalCardId[];

  return {
    ok: true,
    selectedPhysical,
    remainingHand,
  };
}

/**
 * Generates all unique, canonically sorted `CardTypeId` multisets of size `count`
 * selectable from `hand`, optionally requiring all physical cards in `requiredTrumps`
 * to be included in every subset.
 *
 * Identical physical copies (e.g. `C9#0` and `C9#1`) collapse into canonical card
 * types so duplicate legal actions are never produced.
 */
export function generateCanonicalExchangeSubsets(
  hand: readonly PhysicalCardId[],
  count: number,
  requiredTrumps?: readonly PhysicalCardId[],
): readonly (readonly CardTypeId[])[] {
  if (!Number.isInteger(count) || count < 0 || count > hand.length) {
    return Object.freeze([]);
  }

  const handCounts = new Map<PhysicalCardId, number>();
  for (const card of hand) {
    handCounts.set(card, (handCounts.get(card) ?? 0) + 1);
  }

  const requiredTypes: CardTypeId[] = [];
  if (requiredTrumps !== undefined) {
    for (const req of requiredTrumps) {
      const available = handCounts.get(req) ?? 0;
      if (available <= 0) {
        return Object.freeze([]);
      }
      handCounts.set(req, available - 1);
      requiredTypes.push(cardTypeOf(req));
    }
  }

  const remainingCount = count - requiredTypes.length;
  if (remainingCount < 0) {
    return Object.freeze([]);
  }

  if (remainingCount === 0) {
    const single = Object.freeze(
      canonicalSortCards(requiredTypes) as CardTypeId[],
    );
    return Object.freeze([single]);
  }

  const optionalTypeCounts = new Map<CardTypeId, number>();
  for (const [card, available] of handCounts.entries()) {
    if (available > 0) {
      const cardType = cardTypeOf(card);
      optionalTypeCounts.set(
        cardType,
        (optionalTypeCounts.get(cardType) ?? 0) + available,
      );
    }
  }

  const sortedOptionalTypes = canonicalSortCards(
    Array.from(optionalTypeCounts.keys()),
  ) as CardTypeId[];
  const entries: readonly (readonly [CardTypeId, number])[] =
    sortedOptionalTypes.map((cardType) => [
      cardType,
      optionalTypeCounts.get(cardType)!,
    ]);

  const suffixAvailable = new Array<number>(entries.length + 1).fill(0);
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    suffixAvailable[i] = suffixAvailable[i + 1]! + entries[i]![1];
  }

  if (remainingCount > suffixAvailable[0]!) {
    return Object.freeze([]);
  }

  const results: (readonly CardTypeId[])[] = [];
  const chosen: CardTypeId[] = [];

  const backtrack = (index: number, needed: number): void => {
    if (needed === 0) {
      const subset = canonicalSortCards([
        ...requiredTypes,
        ...chosen,
      ]) as CardTypeId[];
      results.push(Object.freeze(subset));
      return;
    }

    if (index >= entries.length || needed > suffixAvailable[index]!) {
      return;
    }

    const [cardType, maxAvailable] = entries[index]!;
    const maxTake = Math.min(maxAvailable, needed);
    const minTake = Math.max(0, needed - suffixAvailable[index + 1]!);

    for (let take = minTake; take <= maxTake; take += 1) {
      for (let k = 0; k < take; k += 1) {
        chosen.push(cardType);
      }
      backtrack(index + 1, needed - take);
      for (let k = 0; k < take; k += 1) {
        chosen.pop();
      }
    }
  };

  backtrack(0, remainingCount);

  results.sort((a, b) => compareCodeUnits(a.join(","), b.join(",")));
  return Object.freeze(results);
}

function applyPovertyOffer(
  state: AuthoritativeHandStateV3,
  seat: Seat,
  cards: readonly CardId[],
): PhaseHandlerResultV3 {
  const { armutSeat, candidateOrder } = state.poverty;
  if (armutSeat === null || seat !== armutSeat) {
    return rejectAction(
      "wrong_seat",
      `Expected armutSeat ${String(armutSeat)} to submit poverty_offer, got seat ${seat}`,
    );
  }

  if (candidateOrder.length === 0) {
    return rejectAction(
      "rule_violation",
      "Cannot submit poverty_offer when poverty.candidateOrder is empty",
    );
  }

  const armutRules = state.definition.rules.spec.armut;
  const armutHand = state.hands[armutSeat];
  const resolved = resolveCardsFromHand(
    armutHand,
    cards,
    armutRules.exchangeCount,
    "poverty_offer",
  );
  if (!resolved.ok) {
    return rejectAction(resolved.reason, resolved.detail);
  }

  const normalCtx = getNormalPlayTrumpContext(state);
  if (armutRules.mustOfferAllTrumps) {
    const requiredTrumps = armutHand.filter((card) => isTrump(card, normalCtx));
    const selectedSet = new Set<PhysicalCardId>(resolved.selectedPhysical);
    for (const trumpCard of requiredTrumps) {
      if (!selectedSet.has(trumpCard)) {
        return rejectAction(
          "rule_violation",
          `poverty_offer must include all normal-play trumps in hand (missing ${trumpCard})`,
        );
      }
    }
  }

  const trumpCountOffered = resolved.selectedPhysical.filter((card) =>
    isTrump(card, normalCtx),
  ).length;

  const nextHands: Record<Seat, readonly PhysicalCardId[]> = {
    0: state.hands[0],
    1: state.hands[1],
    2: state.hands[2],
    3: state.hands[3],
  };
  nextHands[armutSeat] = resolved.remainingHand;

  const nextState: AuthoritativeHandStateV3 = {
    ...state,
    phase: "poverty_acceptance",
    activeSeat: candidateOrder[0]!,
    hands: nextHands,
    poverty: {
      ...state.poverty,
      offeredCards: resolved.selectedPhysical,
      trumpCountOffered,
      exchangeStage: "awaiting_acceptance",
    },
  };

  const publicEvents: readonly PublicGameEvent[] = [
    { type: "poverty_offered", seat, trumpCount: trumpCountOffered },
    { type: "phase_changed", phase: "poverty_acceptance" },
  ];
  const privateEvents: Partial<Record<Seat, readonly PrivateGameEvent[]>> = {
    [armutSeat]: [{ type: "cards_given", cards: resolved.selectedPhysical }],
  };

  return {
    accepted: true,
    nextState,
    publicEvents,
    privateEvents,
  };
}

function applyPovertyReturn(
  state: AuthoritativeHandStateV3,
  seat: Seat,
  cards: readonly CardId[],
): PhaseHandlerResultV3 {
  const { armutSeat, partnerSeat } = state.poverty;
  if (armutSeat === null || partnerSeat === null || seat !== partnerSeat) {
    return rejectAction(
      "wrong_seat",
      `Expected partnerSeat ${String(partnerSeat)} to submit poverty_return, got seat ${seat}`,
    );
  }

  const armutRules = state.definition.rules.spec.armut;
  const partnerHand = state.hands[partnerSeat];
  const resolved = resolveCardsFromHand(
    partnerHand,
    cards,
    armutRules.exchangeCount,
    "poverty_return",
  );
  if (!resolved.ok) {
    return rejectAction(resolved.reason, resolved.detail);
  }

  const nextArmutHand = canonicalSortCards([
    ...state.hands[armutSeat],
    ...resolved.selectedPhysical,
  ]) as PhysicalCardId[];

  const nextHands: Record<Seat, readonly PhysicalCardId[]> = {
    0: state.hands[0],
    1: state.hands[1],
    2: state.hands[2],
    3: state.hands[3],
  };
  nextHands[partnerSeat] = resolved.remainingHand;
  nextHands[armutSeat] = nextArmutHand;

  const nextState: AuthoritativeHandStateV3 = {
    ...state,
    phase: "play",
    activeSeat: state.openingSeat,
    hands: nextHands,
    poverty: {
      ...state.poverty,
      returnedCards: resolved.selectedPhysical,
      exchangeStage: "completed",
    },
  };

  const publicEvents: readonly PublicGameEvent[] = [
    { type: "poverty_returned", seat },
    { type: "phase_changed", phase: "play" },
  ];
  const privateEvents: Partial<Record<Seat, readonly PrivateGameEvent[]>> = {
    [partnerSeat]: [{ type: "cards_given", cards: resolved.selectedPhysical }],
    [armutSeat]: [{ type: "cards_received", cards: resolved.selectedPhysical }],
  };

  return {
    accepted: true,
    nextState,
    publicEvents,
    privateEvents,
  };
}

export const povertyExchangePhaseHandler: PhaseHandlerV3 = {
  phase: "poverty_exchange",

  legalActions(state: AuthoritativeHandStateV3): readonly LegalActionV3[] {
    if (state.phase !== "poverty_exchange") {
      return Object.freeze([]);
    }

    const armutRules = state.definition.rules.spec.armut;
    const { exchangeStage, armutSeat, partnerSeat } = state.poverty;

    if (exchangeStage === "awaiting_offer") {
      if (armutSeat === null || state.activeSeat !== armutSeat) {
        return Object.freeze([]);
      }
      const armutHand = state.hands[armutSeat];
      const requiredTrumps = armutRules.mustOfferAllTrumps
        ? getNormalPlayTrumpsInHand(armutHand, state)
        : undefined;
      const subsets = generateCanonicalExchangeSubsets(
        armutHand,
        armutRules.exchangeCount,
        requiredTrumps,
      );
      const actions: LegalActionV3[] = subsets.map((subset) => ({
        actionId: `poverty:offer:${subset.join(",")}`,
        action: { type: "poverty_offer", cards: subset },
      }));
      return Object.freeze(canonicalSortActions(actions));
    }

    if (exchangeStage === "awaiting_return") {
      if (partnerSeat === null || state.activeSeat !== partnerSeat) {
        return Object.freeze([]);
      }
      const partnerHand = state.hands[partnerSeat];
      const subsets = generateCanonicalExchangeSubsets(
        partnerHand,
        armutRules.exchangeCount,
      );
      const actions: LegalActionV3[] = subsets.map((subset) => ({
        actionId: `poverty:return:${subset.join(",")}`,
        action: { type: "poverty_return", cards: subset },
      }));
      return Object.freeze(canonicalSortActions(actions));
    }

    return Object.freeze([]);
  },

  apply(
    state: AuthoritativeHandStateV3,
    seat: Seat,
    action: GameActionV3,
  ): PhaseHandlerResultV3 {
    if (state.phase !== "poverty_exchange") {
      return rejectAction(
        "wrong_phase",
        `povertyExchangePhaseHandler cannot handle phase "${state.phase}"`,
      );
    }

    if (seat !== state.activeSeat) {
      return rejectAction(
        "wrong_seat",
        `Expected activeSeat ${String(state.activeSeat)}, got ${seat}`,
      );
    }

    const { exchangeStage } = state.poverty;
    if (exchangeStage === "awaiting_offer") {
      if (action.type !== "poverty_offer") {
        return rejectAction(
          "wrong_phase",
          `Expected "poverty_offer" during awaiting_offer stage, got "${action.type}"`,
        );
      }
      return applyPovertyOffer(state, seat, action.cards);
    }

    if (exchangeStage === "awaiting_return") {
      if (action.type !== "poverty_return") {
        return rejectAction(
          "wrong_phase",
          `Expected "poverty_return" during awaiting_return stage, got "${action.type}"`,
        );
      }
      return applyPovertyReturn(state, seat, action.cards);
    }

    return rejectAction(
      "wrong_phase",
      `poverty_exchange is not active in exchangeStage "${exchangeStage}"`,
    );
  },
};

export const povertyAcceptancePhaseHandler: PhaseHandlerV3 = {
  phase: "poverty_acceptance",

  legalActions(state: AuthoritativeHandStateV3): readonly LegalActionV3[] {
    if (
      state.phase !== "poverty_acceptance" ||
      state.poverty.exchangeStage !== "awaiting_acceptance" ||
      state.poverty.armutSeat === null ||
      state.activeSeat === null
    ) {
      return Object.freeze([]);
    }

    return Object.freeze([
      { actionId: "poverty:accept", action: { type: "poverty_accept" } },
      { actionId: "poverty:reject", action: { type: "poverty_reject" } },
    ]);
  },

  apply(
    state: AuthoritativeHandStateV3,
    seat: Seat,
    action: GameActionV3,
  ): PhaseHandlerResultV3 {
    if (state.phase !== "poverty_acceptance") {
      return rejectAction(
        "wrong_phase",
        `povertyAcceptancePhaseHandler cannot handle phase "${state.phase}"`,
      );
    }

    if (seat !== state.activeSeat) {
      return rejectAction(
        "wrong_seat",
        `Expected activeSeat ${String(state.activeSeat)}, got ${seat}`,
      );
    }

    if (state.poverty.exchangeStage !== "awaiting_acceptance") {
      return rejectAction(
        "wrong_phase",
        `poverty_acceptance requires exchangeStage "awaiting_acceptance", got "${state.poverty.exchangeStage}"`,
      );
    }

    const { armutSeat, candidateOrder, rejectedSeats, offeredCards } =
      state.poverty;
    if (armutSeat === null) {
      return rejectAction(
        "rule_violation",
        "poverty_acceptance requires a non-null poverty.armutSeat",
      );
    }

    if (seat === armutSeat) {
      return rejectAction(
        "rule_violation",
        `armutSeat ${armutSeat} cannot accept or reject their own poverty offer`,
      );
    }

    if (!candidateOrder.includes(seat) || rejectedSeats.includes(seat)) {
      return rejectAction(
        "wrong_seat",
        `Seat ${seat} is not an eligible remaining candidate for poverty acceptance`,
      );
    }

    if (action.type === "poverty_accept") {
      const nextPartnerHand = canonicalSortCards([
        ...state.hands[seat],
        ...offeredCards,
      ]) as PhysicalCardId[];

      const nextHands: Record<Seat, readonly PhysicalCardId[]> = {
        0: state.hands[0],
        1: state.hands[1],
        2: state.hands[2],
        3: state.hands[3],
      };
      nextHands[seat] = nextPartnerHand;

      const re: readonly Seat[] =
        armutSeat < seat ? [armutSeat, seat] : [seat, armutSeat];
      const kontra: readonly Seat[] = SEATS.filter(
        (s) => s !== armutSeat && s !== seat,
      );

      const nextState: AuthoritativeHandStateV3 = {
        ...state,
        phase: "poverty_exchange",
        activeSeat: seat,
        hands: nextHands,
        parties: {
          type: "resolved",
          re,
          kontra,
        },
        poverty: {
          ...state.poverty,
          partnerSeat: seat,
          offeredCards: [],
          exchangeStage: "awaiting_return",
        },
      };

      const publicEvents: readonly PublicGameEvent[] = [
        { type: "poverty_accepted", seat },
        { type: "phase_changed", phase: "poverty_exchange" },
      ];
      const privateEvents: Partial<Record<Seat, readonly PrivateGameEvent[]>> =
        {
          [seat]: [{ type: "cards_received", cards: [...offeredCards] }],
        };

      return {
        accepted: true,
        nextState,
        publicEvents,
        privateEvents,
      };
    }

    if (action.type === "poverty_reject") {
      const nextRejectedSeats: readonly Seat[] = [...rejectedSeats, seat];
      const nextCandidate = candidateOrder.find(
        (candidate) => !nextRejectedSeats.includes(candidate),
      );

      if (nextCandidate !== undefined) {
        const nextState: AuthoritativeHandStateV3 = {
          ...state,
          activeSeat: nextCandidate,
          poverty: {
            ...state.poverty,
            rejectedSeats: nextRejectedSeats,
          },
        };

        return {
          accepted: true,
          nextState,
          publicEvents: [{ type: "poverty_rejected", seat }],
        };
      }

      // All candidates rejected: restore offered cards to armutSeat.
      const restoredArmutHand = canonicalSortCards([
        ...state.hands[armutSeat],
        ...offeredCards,
      ]) as PhysicalCardId[];

      const nextHands: Record<Seat, readonly PhysicalCardId[]> = {
        0: state.hands[0],
        1: state.hands[1],
        2: state.hands[2],
        3: state.hands[3],
      };
      nextHands[armutSeat] = restoredArmutHand;

      const completedPoverty = {
        ...state.poverty,
        rejectedSeats: nextRejectedSeats,
        offeredCards: [],
        exchangeStage: "completed" as const,
      };

      const noAcceptanceOutcome =
        state.definition.rules.spec.armut.noAcceptanceOutcome;

      if (noAcceptanceOutcome === "redeal") {
        const nextState: AuthoritativeHandStateV3 = {
          ...state,
          phase: "completed",
          activeSeat: null,
          hands: nextHands,
          poverty: completedPoverty,
          outcome: {
            type: "redeal",
            reason: "armut_no_acceptance",
            initiatorSeat: armutSeat,
          },
        };

        return {
          accepted: true,
          nextState,
          publicEvents: [
            { type: "poverty_rejected", seat },
            { type: "phase_changed", phase: "completed" },
          ],
        };
      }

      // forced_normal
      const { parties, hochzeit } = computeForcedNormalPartiesAndHochzeit(
        state,
        nextHands,
      );
      const nextState: AuthoritativeHandStateV3 = {
        ...state,
        phase: "play",
        activeSeat: state.openingSeat,
        contract: { type: "normal" },
        parties,
        hochzeit,
        hands: nextHands,
        poverty: completedPoverty,
      };

      return {
        accepted: true,
        nextState,
        publicEvents: [
          { type: "poverty_rejected", seat },
          { type: "phase_changed", phase: "play" },
        ],
        privateEvents: {
          [armutSeat]: [{ type: "cards_received", cards: [...offeredCards] }],
        },
      };
    }

    return rejectAction(
      "wrong_phase",
      `Expected "poverty_accept" or "poverty_reject" during poverty_acceptance, got "${action.type}"`,
    );
  },
};
