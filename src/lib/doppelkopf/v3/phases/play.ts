import {
  classifyCard,
  createTrickState,
  evaluateTrickWinner,
  followCategory,
  legalCardsForTrick,
  legalCardTypesForTrick,
  type CardMechanicsContextV3,
  type TrickPlayV3,
} from "../cards";
import { canonicalSortCards, canonicalUniqueSortedStrings } from "../codec";
import type {
  GameActionV3,
  LegalActionV3,
  PlayAction,
} from "../engine/contracts/actions";
import type { Seat } from "../engine/contracts/core";
import type { PublicGameEvent } from "../engine/contracts/events";
import type {
  AnnouncementRecordV3,
  AuthoritativeHandStateV3,
  PhaseHandlerResultV3,
  PhaseHandlerV3,
  PublicVoidSuitsV3,
} from "../engine/kernel";
import {
  cardTypeOf,
  isCardTypeId,
  isPhysicalCardId,
  nextSeat,
  type CardTypeId,
  type PhysicalCardId,
  type Suit,
} from "../prng";
import type { SoloFamilyV3 } from "../rules";
import {
  emptyPartyAnnouncements,
  settleHand,
  type PartyAnnouncementsV3,
  type ResolvedPartiesV3,
} from "../scoring";
import { evaluateHochzeitOnTrickCompleted } from "./hochzeit";
import { applyMetaAction, legalMetaActionsForSeat } from "./meta-actions";

const SUIT_SOLO_TRUMP_SUIT: Readonly<Partial<Record<SoloFamilyV3, Suit>>> = {
  clubs: "C",
  spades: "S",
  hearts: "H",
  diamonds: "D",
};

function promotionTrumpSuitForContract(
  state: AuthoritativeHandStateV3,
): Suit | null {
  const contract = state.contract;
  if (contract === null) {
    return null;
  }
  if (
    contract.type === "normal" ||
    contract.type === "hochzeit" ||
    contract.type === "armut"
  ) {
    return state.definition.rules.spec.trump.normalTrumpSuit;
  }
  if (!state.definition.rules.spec.promotions.schweineInSolo) {
    return null;
  }
  return SUIT_SOLO_TRUMP_SUIT[contract.family] ?? null;
}

export function buildCardMechanicsContext(
  state: AuthoritativeHandStateV3,
): CardMechanicsContextV3 {
  return {
    contract: state.contract ?? { type: "normal" },
    trumpConfig: state.definition.rules.derived.trumpConfig,
    schweineActive: state.promotions.schweineActive,
    superschweineActive: state.promotions.superschweineActive,
    isFinalTrick:
      state.tricks.length === state.definition.rules.derived.tricksPerHand - 1,
  };
}

function getLeadCard(state: AuthoritativeHandStateV3): PhysicalCardId | null {
  if (state.currentTrick === null || state.currentTrick.plays.length === 0) {
    return null;
  }
  return state.currentTrick.plays[0]!.card;
}

function resolvePhysicalCard(
  hand: readonly PhysicalCardId[],
  cardInput: string,
  seat: Seat,
):
  | { readonly ok: true; readonly card: PhysicalCardId }
  | {
      readonly ok: false;
      readonly reason: "malformed_action" | "rule_violation";
      readonly detail: string;
    } {
  const physical = isPhysicalCardId(cardInput);
  if (physical && !hand.includes(cardInput)) {
    return {
      ok: false,
      reason: "rule_violation",
      detail: `Seat ${seat} does not hold physical card "${cardInput}"`,
    };
  }

  const cardType = physical ? cardTypeOf(cardInput) : cardInput;
  if (isCardTypeId(cardType)) {
    const matching = hand.filter((card) => cardTypeOf(card) === cardType);
    if (matching.length === 0) {
      return {
        ok: false,
        reason: "rule_violation",
        detail: `Seat ${seat} does not hold card type "${cardInput}"`,
      };
    }
    const sorted = canonicalSortCards(matching) as readonly PhysicalCardId[];
    return { ok: true, card: sorted[0]! };
  }

  return {
    ok: false,
    reason: "malformed_action",
    detail: `Invalid card identifier "${cardInput}"`,
  };
}

function toPartyAnnouncements(
  records: readonly AnnouncementRecordV3[],
): PartyAnnouncementsV3 {
  if (records.length === 0) {
    return emptyPartyAnnouncements();
  }

  let announced = false;
  let no90 = false;
  let no60 = false;
  let no30 = false;
  let schwarz = false;

  for (const record of records) {
    switch (record.level) {
      case "re":
      case "kontra":
        announced = true;
        break;
      case "no_90":
        announced = true;
        no90 = true;
        break;
      case "no_60":
        announced = true;
        no90 = true;
        no60 = true;
        break;
      case "no_30":
        announced = true;
        no90 = true;
        no60 = true;
        no30 = true;
        break;
      case "schwarz":
        announced = true;
        no90 = true;
        no60 = true;
        no30 = true;
        schwarz = true;
        break;
    }
  }

  return {
    announced,
    no90,
    no60,
    no30,
    schwarz,
  };
}

function recordVoidIfFailedToFollow(
  publicVoidSuits: PublicVoidSuitsV3,
  seat: Seat,
  leadCard: PhysicalCardId | null,
  playedCard: PhysicalCardId,
  ctx: CardMechanicsContextV3,
): PublicVoidSuitsV3 {
  if (leadCard === null) {
    return publicVoidSuits;
  }

  const required = followCategory(leadCard, ctx);
  const played = classifyCard(playedCard, ctx);
  const followed =
    (required.isTrump && played.isTrump) ||
    (!required.isTrump && !played.isTrump && required.suit === played.suit);

  if (followed) {
    return publicVoidSuits;
  }

  const voidCategory: "trump" | Suit = required.isTrump
    ? "trump"
    : required.suit;
  const existing = publicVoidSuits[seat];
  if (existing.includes(voidCategory)) {
    return publicVoidSuits;
  }

  const nextSeatVoids = canonicalUniqueSortedStrings([
    ...existing,
    voidCategory,
  ]) as readonly ("trump" | Suit)[];

  return {
    ...publicVoidSuits,
    [seat]: nextSeatVoids,
  };
}

export function legalPlayCardActions(
  state: AuthoritativeHandStateV3,
): readonly LegalActionV3[] {
  if (state.phase !== "play" || state.activeSeat === null) {
    return Object.freeze([]);
  }

  const hand = state.hands[state.activeSeat];
  const leadCard = getLeadCard(state);
  const ctx = buildCardMechanicsContext(state);

  const legalTypes = canonicalSortCards(
    legalCardTypesForTrick(hand, leadCard, ctx),
  ) as readonly CardTypeId[];

  return Object.freeze(
    legalTypes.map(
      (cardType): LegalActionV3 => ({
        actionId: `play:${cardType}`,
        action: { type: "play_card", card: cardType },
      }),
    ),
  );
}

export function applyPlayCard(
  state: AuthoritativeHandStateV3,
  seat: Seat,
  action: PlayAction,
): PhaseHandlerResultV3 {
  if (state.phase !== "play") {
    return {
      accepted: false,
      reason: "wrong_phase",
      detail: `Play handler cannot run in phase "${state.phase}"`,
    };
  }

  if (seat !== state.activeSeat) {
    return {
      accepted: false,
      reason: "wrong_seat",
      detail: `Expected activeSeat ${String(state.activeSeat)}, got ${seat}`,
    };
  }

  const hand = state.hands[seat];
  const resolved = resolvePhysicalCard(hand, action.card, seat);
  if (!resolved.ok) {
    return {
      accepted: false,
      reason: resolved.reason,
      detail: resolved.detail,
    };
  }

  const physicalCard = resolved.card;
  const leadCard = getLeadCard(state);
  const ctx = buildCardMechanicsContext(state);

  const legalCards = legalCardsForTrick(hand, leadCard, ctx);
  if (!legalCards.includes(physicalCard)) {
    return {
      accepted: false,
      reason: "rule_violation",
      detail: `Card "${physicalCard}" is not a legal play for seat ${seat}`,
    };
  }

  const rules = state.definition.rules;
  let nextPromotions = state.promotions;
  const publicEvents: PublicGameEvent[] = [];

  if (
    rules.spec.promotions.schweineEnabled &&
    rules.spec.promotions.schweineTiming === "on_first_play" &&
    !state.promotions.schweineActive
  ) {
    const trumpSuit = promotionTrumpSuitForContract(state);
    if (trumpSuit !== null) {
      const aceType = `${trumpSuit}A`;
      const ace0 = `${trumpSuit}A#0` as PhysicalCardId;
      const ace1 = `${trumpSuit}A#1` as PhysicalCardId;
      if (
        cardTypeOf(physicalCard) === aceType &&
        hand.includes(ace0) &&
        hand.includes(ace1)
      ) {
        nextPromotions = {
          ...state.promotions,
          schweineSeat: seat,
          schweineActive: true,
        };
        publicEvents.push({
          type: "schweine_declared",
          seat,
          schweineType: "schweine",
        });
      }
    }
  }

  const effectiveCtx: CardMechanicsContextV3 =
    nextPromotions.schweineActive !== ctx.schweineActive
      ? { ...ctx, schweineActive: nextPromotions.schweineActive }
      : ctx;

  const nextHands: Record<Seat, readonly PhysicalCardId[]> = {
    ...state.hands,
    [seat]: hand.filter((c) => c !== physicalCard),
  };

  const nextPublicVoidSuits = recordVoidIfFailedToFollow(
    state.publicVoidSuits,
    seat,
    leadCard,
    physicalCard,
    effectiveCtx,
  );

  publicEvents.push({ type: "card_played", seat, card: physicalCard });

  const trickIndex =
    state.currentTrick !== null
      ? state.currentTrick.trickIndex
      : state.tricks.length;
  const leader = state.currentTrick !== null ? state.currentTrick.leader : seat;
  const nextPlays: readonly TrickPlayV3[] =
    state.currentTrick !== null
      ? [...state.currentTrick.plays, { seat, card: physicalCard }]
      : [{ seat, card: physicalCard }];

  const nextAnnouncements = {
    ...state.announcements,
    passedMetaSeats: [] as readonly Seat[],
  };

  if (nextPlays.length < 4) {
    const nextCurrentTrick = createTrickState(
      trickIndex,
      leader,
      nextPlays,
      effectiveCtx,
    );

    return {
      accepted: true,
      nextState: {
        ...state,
        phase: "play",
        activeSeat: nextSeat(seat),
        hands: nextHands,
        currentTrick: nextCurrentTrick,
        promotions: nextPromotions,
        announcements: nextAnnouncements,
        publicVoidSuits: nextPublicVoidSuits,
      },
      publicEvents,
    };
  }

  const evaluation = evaluateTrickWinner(nextPlays, effectiveCtx);
  const completedTrick = createTrickState(
    trickIndex,
    leader,
    nextPlays,
    effectiveCtx,
  );
  const nextTricks = [...state.tricks, completedTrick];

  publicEvents.push({
    type: "trick_completed",
    trickIndex: completedTrick.trickIndex,
    leader: completedTrick.leader,
    winner: evaluation.winner,
    cards: nextPlays.map((p) => p.card),
    points: completedTrick.points,
  });

  const stateForHochzeit =
    nextPromotions !== state.promotions
      ? { ...state, promotions: nextPromotions }
      : state;
  const hochzeitEval = evaluateHochzeitOnTrickCompleted(
    stateForHochzeit,
    completedTrick,
  );

  if (
    !state.hochzeit.clarified &&
    hochzeitEval.hochzeit.clarified &&
    hochzeitEval.hochzeit.partnerSeat !== null
  ) {
    publicEvents.push({
      type: "hochzeit_clarified",
      hochzeitSeat: hochzeitEval.hochzeit.hochzeitSeat!,
      partnerSeat: hochzeitEval.hochzeit.partnerSeat,
      trickIndex: completedTrick.trickIndex,
    });
  } else if (
    !state.hochzeit.clarified &&
    hochzeitEval.hochzeit.clarified &&
    hochzeitEval.hochzeit.silentSolo &&
    !hochzeitEval.redeal
  ) {
    publicEvents.push({
      type: "hochzeit_silent_solo",
      hochzeitSeat: hochzeitEval.hochzeit.hochzeitSeat!,
      trickIndex: completedTrick.trickIndex,
    });
  }

  if (hochzeitEval.redeal) {
    const initiatorSeat =
      state.parties.type === "contingent"
        ? state.parties.hochzeitSeat
        : state.hochzeit.hochzeitSeat;

    publicEvents.push({ type: "phase_changed", phase: "completed" });

    return {
      accepted: true,
      nextState: {
        ...state,
        phase: "completed",
        activeSeat: null,
        parties: hochzeitEval.parties,
        hochzeit: hochzeitEval.hochzeit,
        promotions: nextPromotions,
        hands: nextHands,
        tricks: nextTricks,
        currentTrick: null,
        announcements: nextAnnouncements,
        publicVoidSuits: nextPublicVoidSuits,
        outcome: {
          type: "redeal",
          reason: "hochzeit_unresolved",
          initiatorSeat,
        },
      },
      publicEvents,
    };
  }

  if (nextTricks.length === state.definition.rules.derived.tricksPerHand) {
    if (hochzeitEval.parties.type !== "resolved") {
      return {
        accepted: false,
        reason: "rule_violation",
        detail: "Cannot settle completed hand while parties remain contingent",
      };
    }

    const resolvedParties: ResolvedPartiesV3 = {
      re: hochzeitEval.parties.re,
      kontra: hochzeitEval.parties.kontra,
      soloSeat:
        hochzeitEval.parties.soloSeat ??
        (hochzeitEval.parties.re.length === 1
          ? hochzeitEval.parties.re[0]!
          : null),
    };

    const settlement = settleHand({
      rules: state.definition.rules,
      contract: state.contract ?? { type: "normal" },
      parties: resolvedParties,
      tricks: nextTricks,
      announcements: {
        re: toPartyAnnouncements(state.announcements.re),
        kontra: toPartyAnnouncements(state.announcements.kontra),
      },
      initialHands: state.initialHands,
      schweineActive: nextPromotions.schweineActive,
    });

    publicEvents.push({ type: "phase_changed", phase: "completed" });

    return {
      accepted: true,
      nextState: {
        ...state,
        phase: "completed",
        activeSeat: null,
        parties: hochzeitEval.parties,
        hochzeit: hochzeitEval.hochzeit,
        promotions: nextPromotions,
        hands: nextHands,
        tricks: nextTricks,
        currentTrick: null,
        announcements: nextAnnouncements,
        publicVoidSuits: nextPublicVoidSuits,
        outcome: {
          type: "settled",
          utility: settlement.utility,
          summary: settlement,
        },
      },
      publicEvents,
    };
  }

  return {
    accepted: true,
    nextState: {
      ...state,
      phase: "play",
      activeSeat: evaluation.winner,
      parties: hochzeitEval.parties,
      hochzeit: hochzeitEval.hochzeit,
      promotions: nextPromotions,
      hands: nextHands,
      tricks: nextTricks,
      currentTrick: null,
      announcements: nextAnnouncements,
      publicVoidSuits: nextPublicVoidSuits,
    },
    publicEvents,
  };
}

export const playPhaseHandler: PhaseHandlerV3 = {
  phase: "play",
  legalActions(state: AuthoritativeHandStateV3): readonly LegalActionV3[] {
    if (state.phase !== "play" || state.activeSeat === null) {
      return Object.freeze([]);
    }
    return Object.freeze([
      ...legalMetaActionsForSeat(state, state.activeSeat),
      ...legalPlayCardActions(state),
    ]);
  },
  apply(
    state: AuthoritativeHandStateV3,
    seat: Seat,
    action: GameActionV3,
  ): PhaseHandlerResultV3 {
    switch (action.type) {
      case "play_card":
        return applyPlayCard(state, seat, action);
      case "meta_pass":
      case "announce":
      case "declare_schweine":
      case "declare_superschweine":
        return applyMetaAction(state, seat, action);
      default:
        return {
          accepted: false,
          reason: "rule_violation",
          detail: `playPhaseHandler does not handle action type "${action.type}"`,
        };
    }
  },
};
