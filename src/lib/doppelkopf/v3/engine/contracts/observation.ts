import type { ContractKindV3 } from "../../cards/types";
import type { Suit } from "../../prng";
import type { SettlementResultV3 } from "../../scoring/types";
import type {
  AnnouncementLevelV3,
  PovertyExchangeStageV3,
  RedealReasonV3,
} from "../kernel/state";
import type { CardId, ObservationSchemaV3, RelativeSeat } from "./core";
import type { PublicGameEvent, PrivateGameEvent } from "./events";
import type { GamePhaseV3 } from "./state";

export interface PublicTrickPlayV3 {
  readonly seat: RelativeSeat;
  readonly card: CardId;
}

export interface PublicCurrentTrickV3 {
  readonly trickIndex: number;
  readonly leader: RelativeSeat;
  readonly plays: readonly PublicTrickPlayV3[];
}

export interface PublicAnnouncementsV3 {
  readonly re: readonly AnnouncementLevelV3[];
  readonly kontra: readonly AnnouncementLevelV3[];
}

export interface PublicPromotionsV3 {
  readonly schweineSeat: RelativeSeat | null;
  readonly schweineActive: boolean;
  readonly superschweineSeat: RelativeSeat | null;
  readonly superschweineActive: boolean;
}

export interface PublicHochzeitV3 {
  readonly hochzeitSeat: RelativeSeat | null;
  readonly clarified: boolean;
  readonly partnerSeat: RelativeSeat | null;
  readonly clarificationTrickIndex: number | null;
  readonly forcedSolo: boolean;
}

export interface PublicPovertyV3 {
  readonly armutSeat: RelativeSeat | null;
  readonly partnerSeat: RelativeSeat | null;
  readonly trumpCountOffered: number;
  readonly exchangeStage: PovertyExchangeStageV3;
}

export interface PublicRevealedPartiesV3 {
  readonly re: readonly RelativeSeat[];
  readonly kontra: readonly RelativeSeat[];
  readonly soloSeat: RelativeSeat | null;
}

export type PublicHandOutcomeV3 =
  | {
      readonly type: "redeal";
      readonly reason: RedealReasonV3;
      readonly initiatorSeat: RelativeSeat | null;
    }
  | {
      readonly type: "settled";
      readonly settlement: SettlementResultV3;
      readonly utilityByRelativeSeat: Readonly<Record<RelativeSeat, number>>;
      readonly revealedParties: PublicRevealedPartiesV3;
    };

export interface PublicObservationV3 {
  readonly step: number;
  readonly rulesetHash: string;
  readonly dealer: RelativeSeat;
  readonly openingSeat: RelativeSeat;
  readonly activeSeat: RelativeSeat | null;
  readonly contract: ContractKindV3 | null;
  readonly publicSoloSeat: RelativeSeat | null;
  readonly currentTrick: PublicCurrentTrickV3 | null;
  readonly completedTrickCount: number;
  readonly pointsBySeat: Readonly<Record<RelativeSeat, number>>;
  readonly handCounts: Readonly<Record<RelativeSeat, number>>;
  readonly publicVoidSuits: Readonly<
    Record<RelativeSeat, readonly ("trump" | Suit)[]>
  >;
  readonly announcements: PublicAnnouncementsV3;
  readonly promotions: PublicPromotionsV3;
  readonly hochzeit: PublicHochzeitV3;
  readonly poverty: PublicPovertyV3;
  readonly outcome: PublicHandOutcomeV3 | null;
  readonly history: readonly PublicGameEvent[];
}

export interface PrivateObservationV3 {
  readonly hand: readonly string[];
  readonly exchangeMemory: readonly PrivateGameEvent[];
}

export interface AgentObservationV3 {
  readonly schema: ObservationSchemaV3;
  readonly rulesetId: string;
  readonly actor: RelativeSeat; // always self = 0
  readonly decisionId: string;
  readonly phase: GamePhaseV3;
  readonly public: PublicObservationV3;
  readonly private: PrivateObservationV3;
}
