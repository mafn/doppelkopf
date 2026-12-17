import type { ContractKindV3, TrickStateV3 } from "../cards/types";
import type { Seat, SeatUtility } from "../engine/contracts/core";
import type { PhysicalCardId } from "../prng/deck";
import type { CompiledRulesetV3 } from "../rules/types";

export const ANNOUNCEMENT_LEVELS = [
  "re",
  "kontra",
  "no_90",
  "no_60",
  "no_30",
  "schwarz",
] as const;
export type AnnouncementLevelV3 = (typeof ANNOUNCEMENT_LEVELS)[number];

export type PartyV3 = "re" | "kontra";
export type WinnerV3 = PartyV3 | "draw";

export interface PartyAnnouncementsV3 {
  readonly announced: boolean;
  readonly no90: boolean;
  readonly no60: boolean;
  readonly no30: boolean;
  readonly schwarz: boolean;
}

export interface ResolvedPartiesV3 {
  readonly re: readonly Seat[];
  readonly kontra: readonly Seat[];
  readonly soloSeat: Seat | null;
}

export interface ForfeitInfoV3 {
  readonly forfeitingSeat: Seat;
  readonly penaltyPoints?: number;
}

export interface SettlementInputV3 {
  readonly rules: CompiledRulesetV3;
  readonly contract: ContractKindV3;
  readonly parties: ResolvedPartiesV3;
  readonly tricks: readonly TrickStateV3[];
  readonly announcements: {
    readonly re: PartyAnnouncementsV3;
    readonly kontra: PartyAnnouncementsV3;
  };
  readonly initialHands?: Readonly<Record<Seat, readonly PhysicalCardId[]>>;
  readonly forfeit?: ForfeitInfoV3 | null;
  readonly schweineActive?: boolean;
}

export const SCORE_COMPONENT_KINDS = [
  "game_won",
  "under_90",
  "under_60",
  "under_30",
  "schwarz",
  "re_announced",
  "kontra_announced",
  "no_90_announced",
  "no_60_announced",
  "no_30_announced",
  "schwarz_announced",
  "counter_threshold_120",
  "counter_threshold_90",
  "counter_threshold_60",
  "counter_threshold_30",
  "against_the_old",
  "fuchs_gefangen",
  "doppelkopf",
  "karlchen",
  "karlchen_gefangen",
  "forfeit",
] as const;
export type ScoreComponentKindV3 = (typeof SCORE_COMPONENT_KINDS)[number];

export interface ScoreComponentV3 {
  readonly kind: ScoreComponentKindV3;
  readonly beneficiary: PartyV3;
  readonly points: number;
  readonly trickIndex?: number;
}

export interface SettlementResultV3 {
  readonly winner: WinnerV3;
  readonly reEyes: number;
  readonly kontraEyes: number;
  readonly reTrickCount: number;
  readonly kontraTrickCount: number;
  readonly rePoints: number;
  readonly kontraPoints: number;
  readonly netValue: number;
  readonly isSolo: boolean;
  readonly components: readonly ScoreComponentV3[];
  readonly utility: SeatUtility;
}
