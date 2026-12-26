import type { ContractKindV3, TrickStateV3 } from "../../cards";
import { hashCanonicalWithDomain } from "../../codec";
import type { PhysicalCardId, PrngDescriptorV3, Suit } from "../../prng";
import type { ReservationKindV3 } from "../../rules";
import type { SettlementResultV3 } from "../../scoring/types";
import type { ReservationAction } from "../contracts/actions";
import type { GameDefinition, Seat, SeatUtility } from "../contracts/core";
import type { PrivateGameEvent, PublicGameEvent } from "../contracts/events";
import type { GamePhaseV3, PartyState } from "../contracts/state";

export const HAND_STATE_HASH_DOMAIN = "doko-hand-state-v3" as const;

export interface ReservationDecisionV3 {
  readonly seat: Seat;
  readonly action: ReservationAction;
}

export interface ReservationStateV3 {
  readonly order: readonly [Seat, Seat, Seat, Seat];
  readonly decisions: readonly ReservationDecisionV3[];
  readonly resolvedWinnerSeat: Seat | null;
  readonly resolvedKind: ReservationKindV3 | "normal" | null;
}

export type PovertyExchangeStageV3 =
  | "none"
  | "awaiting_offer"
  | "awaiting_acceptance"
  | "awaiting_return"
  | "completed";

export interface PovertyStateV3 {
  readonly armutSeat: Seat | null;
  readonly partnerSeat: Seat | null;
  readonly candidateOrder: readonly Seat[];
  readonly rejectedSeats: readonly Seat[];
  readonly offeredCards: readonly PhysicalCardId[];
  readonly returnedCards: readonly PhysicalCardId[];
  readonly trumpCountOffered: number;
  readonly exchangeStage: PovertyExchangeStageV3;
}

export interface HochzeitStateV3 {
  readonly hochzeitSeat: Seat | null;
  readonly clarified: boolean;
  readonly clarificationTrickIndex: number | null;
  readonly partnerSeat: Seat | null;
  readonly silentSolo: boolean;
}

export type AnnouncementLevelV3 =
  | "re"
  | "kontra"
  | "no_90"
  | "no_60"
  | "no_30"
  | "schwarz";

export interface AnnouncementRecordV3 {
  readonly seat: Seat;
  readonly level: AnnouncementLevelV3;
  readonly trickIndex: number;
  readonly cardsRemaining: number;
}

export interface AnnouncementsStateV3 {
  readonly re: readonly AnnouncementRecordV3[];
  readonly kontra: readonly AnnouncementRecordV3[];
  readonly passedMetaSeats: readonly Seat[];
}

export interface PromotionsStateV3 {
  readonly schweineSeat: Seat | null;
  readonly schweineActive: boolean;
  readonly superschweineSeat: Seat | null;
  readonly superschweineActive: boolean;
}

export type PublicVoidSuitsV3 = Readonly<
  Record<Seat, readonly ("trump" | Suit)[]>
>;

export type RedealReasonV3 =
  | "throw"
  | "armut_no_acceptance"
  | "hochzeit_unresolved";

export type HandOutcomeV3 =
  | {
      readonly type: "redeal";
      readonly reason: RedealReasonV3;
      readonly initiatorSeat: Seat | null;
    }
  | {
      readonly type: "settled";
      readonly utility: SeatUtility;
      readonly summary: SettlementResultV3;
    };

/**
 * Authoritative, canonical-JSON-safe hand state for the Doppelkopf V3 engine.
 *
 * Invariants:
 * - No `undefined` property values, `Set`, or `Map`; absent scalars/objects use `null`.
 * - Deeply frozen by the transition kernel; never mutated in place.
 */
export interface AuthoritativeHandStateV3 {
  readonly definition: GameDefinition;
  readonly phase: GamePhaseV3;
  readonly activeSeat: Seat | null;
  readonly parties: PartyState;
  readonly tricks: readonly TrickStateV3[];
  readonly step: number;
  readonly openingSeat: Seat;
  readonly hands: Readonly<Record<Seat, readonly PhysicalCardId[]>>;
  readonly initialHands: Readonly<Record<Seat, readonly PhysicalCardId[]>>;
  readonly contract: ContractKindV3 | null;
  readonly currentTrick: TrickStateV3 | null;
  readonly reservations: ReservationStateV3;
  readonly poverty: PovertyStateV3;
  readonly hochzeit: HochzeitStateV3;
  readonly announcements: AnnouncementsStateV3;
  readonly promotions: PromotionsStateV3;
  readonly publicVoidSuits: PublicVoidSuitsV3;
  readonly publicEventLog: readonly PublicGameEvent[];
  readonly privateEventLog: Readonly<Record<Seat, readonly PrivateGameEvent[]>>;
  readonly outcome: HandOutcomeV3 | null;
  readonly finalPrng: PrngDescriptorV3;
}

export function hashHandState(state: AuthoritativeHandStateV3): string {
  return hashCanonicalWithDomain(HAND_STATE_HASH_DOMAIN, state);
}
