import { canonicalSortCards, hashCanonicalWithDomain } from "../codec";
import {
  SEATS,
  cardTypeOf,
  isPhysicalCardId,
  relativeSeat,
  type CardTypeId,
  type Suit,
} from "../prng";
import { deepFreeze } from "../rules";
import type { ObservationSchemaV3, RelativeSeat, Seat } from "./contracts/core";
import type { PrivateGameEvent, PublicGameEvent } from "./contracts/events";
import type {
  AgentObservationV3,
  PrivateObservationV3,
  PublicAnnouncementsV3,
  PublicCurrentTrickV3,
  PublicHandOutcomeV3,
  PublicHochzeitV3,
  PublicObservationV3,
  PublicPovertyV3,
  PublicPromotionsV3,
  PublicTrickPlayV3,
} from "./contracts/observation";
import { isValidSeat, type AuthoritativeHandStateV3 } from "./kernel";

export const OBSERVATION_SCHEMA_V3: ObservationSchemaV3 = "doko-observation-v3";
export const OBSERVATION_HASH_DOMAIN = "doko-observation-v3" as const;
export const DECISION_ID_HASH_DOMAIN = "doko-decision-v3" as const;

function toCanonicalCardType(card: string): CardTypeId {
  return isPhysicalCardId(card) ? cardTypeOf(card) : (card as CardTypeId);
}

function projectPublicEvent(
  event: PublicGameEvent,
  observerSeat: Seat,
): PublicGameEvent {
  switch (event.type) {
    case "phase_changed":
      return Object.freeze({
        type: "phase_changed" as const,
        phase: event.phase,
      });
    case "reservation":
      if (event.family !== undefined) {
        return Object.freeze({
          type: "reservation" as const,
          seat: relativeSeat(observerSeat, event.seat),
          action: event.action,
          family: event.family,
        });
      }
      return Object.freeze({
        type: "reservation" as const,
        seat: relativeSeat(observerSeat, event.seat),
        action: event.action,
      });
    case "card_played":
      return Object.freeze({
        type: "card_played" as const,
        seat: relativeSeat(observerSeat, event.seat),
        card: toCanonicalCardType(event.card),
      });
    case "trick_completed":
      return Object.freeze({
        type: "trick_completed" as const,
        trickIndex: event.trickIndex,
        leader: relativeSeat(observerSeat, event.leader),
        winner: relativeSeat(observerSeat, event.winner),
        cards: Object.freeze(event.cards.map(toCanonicalCardType)),
        points: event.points,
      });
    case "announcement":
      return Object.freeze({
        type: "announcement" as const,
        seat: relativeSeat(observerSeat, event.seat),
        announcement: event.announcement,
      });
    case "poverty_offered":
      return Object.freeze({
        type: "poverty_offered" as const,
        seat: relativeSeat(observerSeat, event.seat),
        trumpCount: event.trumpCount,
      });
    case "poverty_accepted":
      return Object.freeze({
        type: "poverty_accepted" as const,
        seat: relativeSeat(observerSeat, event.seat),
      });
    case "poverty_rejected":
      return Object.freeze({
        type: "poverty_rejected" as const,
        seat: relativeSeat(observerSeat, event.seat),
      });
    case "poverty_returned":
      return Object.freeze({
        type: "poverty_returned" as const,
        seat: relativeSeat(observerSeat, event.seat),
      });
    case "hochzeit_clarified":
      return Object.freeze({
        type: "hochzeit_clarified" as const,
        hochzeitSeat: relativeSeat(observerSeat, event.hochzeitSeat),
        partnerSeat: relativeSeat(observerSeat, event.partnerSeat),
        trickIndex: event.trickIndex,
      });
    case "hochzeit_silent_solo":
      return Object.freeze({
        type: "hochzeit_silent_solo" as const,
        hochzeitSeat: relativeSeat(observerSeat, event.hochzeitSeat),
        trickIndex: event.trickIndex,
      });
    case "meta_pass":
      return Object.freeze({
        type: "meta_pass" as const,
        seat: relativeSeat(observerSeat, event.seat),
      });
    case "schweine_declared":
      return Object.freeze({
        type: "schweine_declared" as const,
        seat: relativeSeat(observerSeat, event.seat),
        schweineType: event.schweineType,
      });
    default: {
      const exhaustive: never = event;
      throw new RangeError(
        `Unsupported public event variant: ${JSON.stringify(exhaustive)}`,
      );
    }
  }
}

function projectExchangeMemory(
  privateEvents: readonly PrivateGameEvent[],
): readonly PrivateGameEvent[] {
  const projected: PrivateGameEvent[] = [];
  for (let i = 0; i < privateEvents.length; i += 1) {
    const event = privateEvents[i]!;
    if (event.type === "cards_given" || event.type === "cards_received") {
      projected.push(
        Object.freeze({
          type: event.type,
          cards: Object.freeze(
            canonicalSortCards(event.cards.map(toCanonicalCardType)),
          ),
        }),
      );
    }
  }
  return Object.freeze(projected);
}

function projectCurrentTrick(
  state: AuthoritativeHandStateV3,
  observerSeat: Seat,
): PublicCurrentTrickV3 | null {
  const trick = state.currentTrick;
  if (trick === null) {
    return null;
  }
  const plays: PublicTrickPlayV3[] = new Array(trick.plays.length);
  for (let i = 0; i < trick.plays.length; i += 1) {
    const play = trick.plays[i]!;
    plays[i] = Object.freeze({
      seat: relativeSeat(observerSeat, play.seat),
      card: toCanonicalCardType(play.card),
    });
  }
  return Object.freeze({
    trickIndex: trick.trickIndex,
    leader: relativeSeat(observerSeat, trick.leader),
    plays: Object.freeze(plays),
  });
}

function projectPointsBySeat(
  state: AuthoritativeHandStateV3,
  observerSeat: Seat,
): Readonly<Record<RelativeSeat, number>> {
  const totals: Record<RelativeSeat, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
  for (let i = 0; i < state.tricks.length; i += 1) {
    const trick = state.tricks[i]!;
    if (trick.winner !== null) {
      const relWinner = relativeSeat(observerSeat, trick.winner);
      totals[relWinner] += trick.points;
    }
  }
  return Object.freeze(totals);
}

function projectHandCounts(
  state: AuthoritativeHandStateV3,
  observerSeat: Seat,
): Readonly<Record<RelativeSeat, number>> {
  const counts: Record<RelativeSeat, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
  for (const s of SEATS) {
    counts[relativeSeat(observerSeat, s)] = state.hands[s].length;
  }
  return Object.freeze(counts);
}

function projectPublicVoidSuits(
  state: AuthoritativeHandStateV3,
  observerSeat: Seat,
): Readonly<Record<RelativeSeat, readonly ("trump" | Suit)[]>> {
  const voids: Record<RelativeSeat, readonly ("trump" | Suit)[]> = {
    0: Object.freeze([]),
    1: Object.freeze([]),
    2: Object.freeze([]),
    3: Object.freeze([]),
  };
  for (const s of SEATS) {
    voids[relativeSeat(observerSeat, s)] = Object.freeze([
      ...state.publicVoidSuits[s],
    ]);
  }
  return Object.freeze(voids);
}

function projectHochzeit(
  state: AuthoritativeHandStateV3,
  observerSeat: Seat,
): PublicHochzeitV3 {
  if (state.contract?.type !== "hochzeit") {
    return Object.freeze({
      hochzeitSeat: null,
      clarified: false,
      partnerSeat: null,
      clarificationTrickIndex: null,
      forcedSolo: false,
    });
  }

  const h = state.hochzeit;
  return Object.freeze({
    hochzeitSeat:
      h.hochzeitSeat === null
        ? null
        : relativeSeat(observerSeat, h.hochzeitSeat),
    clarified: h.clarified,
    partnerSeat:
      h.clarified && h.partnerSeat !== null
        ? relativeSeat(observerSeat, h.partnerSeat)
        : null,
    clarificationTrickIndex: h.clarified ? h.clarificationTrickIndex : null,
    forcedSolo: h.clarified && h.silentSolo,
  });
}

function projectOutcome(
  state: AuthoritativeHandStateV3,
  observerSeat: Seat,
): PublicHandOutcomeV3 | null {
  if (state.phase !== "completed" || state.outcome === null) {
    return null;
  }

  if (state.outcome.type === "redeal") {
    return Object.freeze({
      type: "redeal" as const,
      reason: state.outcome.reason,
      initiatorSeat:
        state.outcome.initiatorSeat === null
          ? null
          : relativeSeat(observerSeat, state.outcome.initiatorSeat),
    });
  }

  const rawUtility = state.outcome.utility;
  const utilityByRelativeSeat: Record<RelativeSeat, number> = {
    0: 0,
    1: 0,
    2: 0,
    3: 0,
  };
  for (const s of SEATS) {
    utilityByRelativeSeat[relativeSeat(observerSeat, s)] = rawUtility[s];
  }
  const clonedSummary = structuredClone(state.outcome.summary);
  const settlement = deepFreeze({
    ...clonedSummary,
    utility: { ...utilityByRelativeSeat },
  });

  let reSeats: RelativeSeat[] = [];
  let kontraSeats: RelativeSeat[] = [];
  let soloSeat: RelativeSeat | null = null;
  if (state.parties.type === "resolved") {
    reSeats = state.parties.re
      .map((s) => relativeSeat(observerSeat, s))
      .sort((a, b) => a - b);
    kontraSeats = state.parties.kontra
      .map((s) => relativeSeat(observerSeat, s))
      .sort((a, b) => a - b);
    if (state.parties.soloSeat !== undefined) {
      soloSeat = relativeSeat(observerSeat, state.parties.soloSeat);
    } else if (state.parties.re.length === 1) {
      soloSeat = relativeSeat(observerSeat, state.parties.re[0]!);
    }
  }

  return Object.freeze({
    type: "settled" as const,
    settlement,
    utilityByRelativeSeat: Object.freeze(utilityByRelativeSeat),
    revealedParties: Object.freeze({
      re: Object.freeze(reSeats),
      kontra: Object.freeze(kontraSeats),
      soloSeat,
    }),
  });
}

/**
 * Project an authoritative Doppelkopf V3 hand state into a detached, deeply
 * frozen, actor-relative `AgentObservationV3` for `seat`.
 *
 * Guarantees:
 * - All seats in public history and structured fields are rotated relative to
 *   `seat` (`0 = self`).
 * - All cards in `hand`, `public.currentTrick`, `public.history`, and
 *   `private.exchangeMemory` use canonical `CardTypeId`s without physical
 *   `#0`/`#1` copy suffixes.
 * - No hidden opponent cards, unresolved true teams, future Hochzeit partner,
 *   unannounced silent solo, original ownership, or other seats' private Armut
 *   events ever cross the observation boundary.
 * - `decisionId` is derived strictly from public + observer-private state, so
 *   states in the same information set produce identical observations and hashes.
 */
export function observationFor(
  state: AuthoritativeHandStateV3,
  seat: Seat,
): AgentObservationV3 {
  if (!isValidSeat(seat)) {
    throw new RangeError(
      `Invalid observer seat: expected 0, 1, 2, or 3, got ${String(seat)}`,
    );
  }

  let publicSoloSeat: RelativeSeat | null = null;
  if (
    state.contract?.type === "solo" &&
    state.parties.type === "resolved" &&
    state.parties.soloSeat !== undefined
  ) {
    publicSoloSeat = relativeSeat(seat, state.parties.soloSeat);
  } else if (
    state.contract?.type === "hochzeit" &&
    state.hochzeit.clarified &&
    state.hochzeit.silentSolo &&
    state.hochzeit.hochzeitSeat !== null
  ) {
    publicSoloSeat = relativeSeat(seat, state.hochzeit.hochzeitSeat);
  }

  const announcements: PublicAnnouncementsV3 = Object.freeze({
    re: Object.freeze(state.announcements.re.map((r) => r.level)),
    kontra: Object.freeze(state.announcements.kontra.map((r) => r.level)),
  });

  const promotions: PublicPromotionsV3 = Object.freeze({
    schweineSeat:
      state.promotions.schweineSeat === null
        ? null
        : relativeSeat(seat, state.promotions.schweineSeat),
    schweineActive: state.promotions.schweineActive,
    superschweineSeat:
      state.promotions.superschweineSeat === null
        ? null
        : relativeSeat(seat, state.promotions.superschweineSeat),
    superschweineActive: state.promotions.superschweineActive,
  });

  const poverty: PublicPovertyV3 = Object.freeze({
    armutSeat:
      state.poverty.armutSeat === null
        ? null
        : relativeSeat(seat, state.poverty.armutSeat),
    partnerSeat:
      state.poverty.partnerSeat === null
        ? null
        : relativeSeat(seat, state.poverty.partnerSeat),
    trumpCountOffered: state.poverty.trumpCountOffered,
    exchangeStage: state.poverty.exchangeStage,
  });

  const history: PublicGameEvent[] = new Array(state.publicEventLog.length);
  for (let i = 0; i < state.publicEventLog.length; i += 1) {
    history[i] = projectPublicEvent(state.publicEventLog[i]!, seat);
  }

  const publicObs: PublicObservationV3 = Object.freeze({
    step: state.step,
    rulesetHash: state.definition.rulesetHash,
    dealer: relativeSeat(seat, state.definition.dealer),
    openingSeat: relativeSeat(seat, state.openingSeat),
    activeSeat:
      state.activeSeat === null ? null : relativeSeat(seat, state.activeSeat),
    contract:
      state.contract === null ? null : Object.freeze({ ...state.contract }),
    publicSoloSeat,
    currentTrick: projectCurrentTrick(state, seat),
    completedTrickCount: state.tricks.length,
    pointsBySeat: projectPointsBySeat(state, seat),
    handCounts: projectHandCounts(state, seat),
    publicVoidSuits: projectPublicVoidSuits(state, seat),
    announcements,
    promotions,
    hochzeit: projectHochzeit(state, seat),
    poverty,
    outcome: projectOutcome(state, seat),
    history: Object.freeze(history),
  });

  const privateObs: PrivateObservationV3 = Object.freeze({
    hand: Object.freeze(canonicalSortCards(state.hands[seat].map(cardTypeOf))),
    exchangeMemory: projectExchangeMemory(state.privateEventLog[seat]),
  });

  const decisionId = hashCanonicalWithDomain(DECISION_ID_HASH_DOMAIN, {
    rulesetHash: state.definition.rulesetHash,
    phase: state.phase,
    step: state.step,
    public: publicObs,
    private: privateObs,
  });

  return Object.freeze<AgentObservationV3>({
    schema: OBSERVATION_SCHEMA_V3,
    rulesetId: state.definition.rulesetId,
    actor: 0,
    decisionId,
    phase: state.phase,
    public: publicObs,
    private: privateObs,
  });
}

/**
 * Compute the canonical domain-separated hash of an `AgentObservationV3`.
 */
export function hashObservation(obs: AgentObservationV3): string {
  return hashCanonicalWithDomain(OBSERVATION_HASH_DOMAIN, obs);
}
