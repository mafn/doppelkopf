import { canonicalSortCards, hashCanonicalWithDomain } from "../codec";
import {
  cardTypeOf,
  isPhysicalCardId,
  relativeSeat,
  type CardTypeId,
} from "../prng";
import { deepFreeze } from "../rules";
import type { ObservationSchemaV3, Seat } from "./contracts/core";
import type { PrivateGameEvent, PublicGameEvent } from "./contracts/events";
import type {
  AgentObservationV3,
  PrivateObservationV3,
  PublicObservationV3,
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
      return {
        type: "phase_changed",
        phase: event.phase,
      };
    case "reservation":
      return {
        type: "reservation",
        seat: relativeSeat(observerSeat, event.seat),
        action: event.action,
      };
    case "card_played":
      return {
        type: "card_played",
        seat: relativeSeat(observerSeat, event.seat),
        card: toCanonicalCardType(event.card),
      };
    case "trick_completed":
      return {
        type: "trick_completed",
        winner: relativeSeat(observerSeat, event.winner),
        cards: event.cards.map(toCanonicalCardType),
      };
    case "announcement":
      return {
        type: "announcement",
        seat: relativeSeat(observerSeat, event.seat),
        announcement: event.announcement,
      };
    case "poverty_accepted":
      return {
        type: "poverty_accepted",
        seat: relativeSeat(observerSeat, event.seat),
      };
    case "poverty_rejected":
      return {
        type: "poverty_rejected",
        seat: relativeSeat(observerSeat, event.seat),
      };
    case "poverty_returned":
      return {
        type: "poverty_returned",
        seat: relativeSeat(observerSeat, event.seat),
      };
    case "meta_pass":
      return {
        type: "meta_pass",
        seat: relativeSeat(observerSeat, event.seat),
      };
    case "schweine_declared":
      return {
        type: "schweine_declared",
        seat: relativeSeat(observerSeat, event.seat),
        schweineType: event.schweineType,
      };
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
  for (const event of privateEvents) {
    if (event.type === "cards_given" || event.type === "cards_received") {
      projected.push({
        type: event.type,
        cards: canonicalSortCards(event.cards.map(toCanonicalCardType)),
      });
    }
  }
  return projected;
}

/**
 * Project an authoritative Doppelkopf V3 hand state into a detached, deeply
 * frozen, actor-relative `AgentObservationV3` for `seat`.
 *
 * Guarantees:
 * - All seats in public history are rotated relative to `seat` (`0 = self`).
 * - All cards in `hand`, `public.history`, and `private.exchangeMemory` use
 *   canonical `CardTypeId`s without physical `#0`/`#1` copy suffixes.
 * - No hidden opponent cards, unresolved true teams, future Hochzeit partner,
 *   original ownership, or other seats' private Armut events ever cross the
 *   observation boundary.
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

  const publicSoloSeat =
    state.contract?.type === "solo" &&
    state.parties.type === "resolved" &&
    state.parties.soloSeat !== undefined
      ? relativeSeat(seat, state.parties.soloSeat)
      : null;

  const publicObs: PublicObservationV3 = {
    dealer: relativeSeat(seat, state.definition.dealer),
    openingSeat: relativeSeat(seat, state.openingSeat),
    activeSeat:
      state.activeSeat === null ? null : relativeSeat(seat, state.activeSeat),
    contract: state.contract,
    publicSoloSeat,
    history: state.publicEventLog.map((event) =>
      projectPublicEvent(event, seat),
    ),
  };

  const privateObs: PrivateObservationV3 = {
    hand: canonicalSortCards(state.hands[seat].map(cardTypeOf)),
    exchangeMemory: projectExchangeMemory(state.privateEventLog[seat]),
  };

  const decisionId = hashCanonicalWithDomain(DECISION_ID_HASH_DOMAIN, {
    rulesetHash: state.definition.rulesetHash,
    phase: state.phase,
    step: state.step,
    public: publicObs,
    private: privateObs,
  });

  return deepFreeze<AgentObservationV3>({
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
