import type { DeckSize } from "../prng/deck";

export const RULESET_SPEC_SCHEMA = "doko-ruleset-spec-v3" as const;
export type RulesetSpecSchemaV3 = typeof RULESET_SPEC_SCHEMA;

export const COMPILED_RULESET_SCHEMA = "doko-ruleset-v3" as const;
export type CompiledRulesetSchemaV3 = typeof COMPILED_RULESET_SCHEMA;

export const RULESET_HASH_DOMAIN = "doko-ruleset-v3" as const;
export const RULESET_MECHANICS_HASH_DOMAIN =
  "doko-ruleset-mechanics-v3" as const;

export const SOLO_FAMILIES = [
  "clubs",
  "spades",
  "hearts",
  "diamonds",
  "queens",
  "jacks",
  "fleischlos",
] as const;
export type SoloFamilyV3 = (typeof SOLO_FAMILIES)[number];

export const RESERVATION_KINDS = [
  "throw",
  "pflichtsolo",
  "lustsolo",
  "armut",
  "hochzeit",
] as const;
export type ReservationKindV3 = (typeof RESERVATION_KINDS)[number];

export const SOLO_LEADERS = ["forehand", "soloist"] as const;
export type SoloLeaderV3 = (typeof SOLO_LEADERS)[number];

export const HOCHZEIT_FINDING_RULES = [
  "first_foreign_trick",
  "first_foreign_trump_trick",
  "first_foreign_color_trick",
  "first_foreign_eye_trick",
] as const;
export type HochzeitFindingRuleV3 = (typeof HOCHZEIT_FINDING_RULES)[number];

export const HOCHZEIT_UNRESOLVED_FALLBACKS = ["silent_solo", "redeal"] as const;
export type HochzeitUnresolvedFallbackV3 =
  (typeof HOCHZEIT_UNRESOLVED_FALLBACKS)[number];

export const ARMUT_NO_ACCEPTANCE_OUTCOMES = [
  "redeal",
  "forced_normal",
] as const;
export type ArmutNoAcceptanceOutcomeV3 =
  (typeof ARMUT_NO_ACCEPTANCE_OUTCOMES)[number];

export const DULLE_TIE_MODES = [
  "second_wins",
  "first_wins",
  "second_wins_except_last_trick",
] as const;
export type DulleTieModeV3 = (typeof DULLE_TIE_MODES)[number];

export const SCHWEINE_TIMINGS = [
  "on_first_play",
  "before_first_card",
  "disabled",
] as const;
export type SchweineTimingV3 = (typeof SCHWEINE_TIMINGS)[number];

export const HOCHZEIT_SHIFT_RULES = ["by_clarification_trick", "none"] as const;
export type HochzeitShiftRuleV3 = (typeof HOCHZEIT_SHIFT_RULES)[number];

export const TIE_120_WINNERS = [
  "kontra_unless_no_announcements",
  "kontra",
] as const;
export type Tie120WinnerV3 = (typeof TIE_120_WINNERS)[number];

export const DEALER_ROTATIONS = ["clockwise"] as const;
export type DealerRotationV3 = (typeof DEALER_ROTATIONS)[number];

export type RulesetSolosSpecV3 = {
  readonly enabledFamilies: readonly SoloFamilyV3[];
  readonly reservationPrecedence: readonly ReservationKindV3[];
  readonly soloLeader: SoloLeaderV3;
};

export type RulesetHochzeitSpecV3 = {
  readonly enabled: boolean;
  readonly findingRule: HochzeitFindingRuleV3;
  readonly clarificationMaxTrick: number;
  readonly unresolvedFallback: HochzeitUnresolvedFallbackV3;
  readonly silentSoloEnabled: boolean;
};

export type RulesetArmutSpecV3 = {
  readonly enabled: boolean;
  readonly maxTrumpsToDeclare: number;
  readonly exchangeCount: number;
  readonly mustOfferAllTrumps: boolean;
  readonly noAcceptanceOutcome: ArmutNoAcceptanceOutcomeV3;
};

export type RulesetTrumpSpecV3 = {
  readonly dulleTieMode: DulleTieModeV3;
  readonly normalTrumpSuit: "D";
};

export type RulesetPromotionsSpecV3 = {
  readonly schweineEnabled: boolean;
  readonly schweineTiming: SchweineTimingV3;
  readonly superschweineEnabled: boolean;
  readonly schweineInSolo: boolean;
};

export type RulesetAnnouncementsSpecV3 = {
  readonly enabled: boolean;
  readonly reKontraMinCards: number;
  readonly no90MinCards: number;
  readonly no60MinCards: number;
  readonly no30MinCards: number;
  readonly schwarzMinCards: number;
  readonly hochzeitShiftRule: HochzeitShiftRuleV3;
  readonly pflichtansageOnNo90: boolean;
};

export type RulesetScoringSpecialsSpecV3 = {
  readonly fuchsGefangen: boolean;
  readonly doppelkopf: boolean;
  readonly karlchen: boolean;
  readonly karlchenGefangen: boolean;
};

export type RulesetScoringSpecV3 = {
  readonly specials: RulesetScoringSpecialsSpecV3;
  readonly specialsInSolo: boolean;
  readonly againstTheOldBonus: boolean;
  readonly tie120Winner: Tie120WinnerV3;
  readonly soloMultiplier: 3;
};

export type RulesetRedealsSpecV3 = {
  readonly fiveNinesThrow: boolean;
  readonly fiveKingsThrow: boolean;
  readonly noTrumpThrow: boolean;
};

export type RulesetSessionSpecV3 = {
  readonly bockEnabled: boolean;
  readonly pflichtsoloEnabled: boolean;
  readonly dealerRotation: DealerRotationV3;
};

export type RulesetSpecV3 = {
  readonly schema: RulesetSpecSchemaV3;
  readonly id: string;
  readonly deckSize: DeckSize;
  readonly solos: RulesetSolosSpecV3;
  readonly hochzeit: RulesetHochzeitSpecV3;
  readonly armut: RulesetArmutSpecV3;
  readonly trump: RulesetTrumpSpecV3;
  readonly promotions: RulesetPromotionsSpecV3;
  readonly announcements: RulesetAnnouncementsSpecV3;
  readonly scoring: RulesetScoringSpecV3;
  readonly redeals: RulesetRedealsSpecV3;
  readonly session: RulesetSessionSpecV3;
};

export type CompiledRulesetPhasesV3 = {
  readonly povertyEnabled: boolean;
  readonly hochzeitEnabled: boolean;
  readonly announcementsEnabled: boolean;
  readonly schweineEnabled: boolean;
  readonly superschweineEnabled: boolean;
  readonly throwEnabled: boolean;
};

export type CompiledAnnouncementWindowsV3 = {
  readonly reKontraMinCards: number;
  readonly no90MinCards: number;
  readonly no60MinCards: number;
  readonly no30MinCards: number;
  readonly schwarzMinCards: number;
};

export type CompiledTrumpConfigV3 = {
  readonly deckSize: DeckSize;
  readonly dulleTieMode: DulleTieModeV3;
  readonly normalTrumpSuit: "D";
  readonly schweineEnabled: boolean;
  readonly superschweineEnabled: boolean;
  readonly schweineInSolo: boolean;
};

export type CompiledRulesetDerivedV3 = {
  readonly cardsPerSeat: 10 | 12;
  readonly tricksPerHand: 10 | 12;
  readonly totalEyes: 240;
  readonly phases: CompiledRulesetPhasesV3;
  readonly reservationPrecedenceRank: Readonly<
    Record<ReservationKindV3, number>
  >;
  readonly enabledSoloFamilySet: readonly SoloFamilyV3[];
  readonly announcementWindows: CompiledAnnouncementWindowsV3;
  readonly trumpConfig: CompiledTrumpConfigV3;
};

export type CompiledRulesetV3 = {
  readonly schema: CompiledRulesetSchemaV3;
  readonly id: string;
  readonly hash: string;
  readonly mechanicsHash: string;
  readonly spec: RulesetSpecV3;
  readonly derived: CompiledRulesetDerivedV3;
};

export type RulesetDiagnosticCode =
  | "INVALID_ROOT"
  | "INVALID_OBJECT"
  | "INVALID_SCHEMA"
  | "INVALID_ID"
  | "MISSING_FIELD"
  | "UNKNOWN_KEY"
  | "FUNCTION_NOT_ALLOWED"
  | "INVALID_TYPE"
  | "INVALID_ENUM"
  | "INVALID_LITERAL"
  | "INVALID_RANGE"
  | "DUPLICATE_ENTRY"
  | "MISSING_PRECEDENCE_KIND"
  | "INCOMPATIBLE_COMBINATION"
  | "INVALID_THRESHOLD_ORDER";

export type RulesetDiagnostic = {
  readonly code: RulesetDiagnosticCode;
  readonly path: string;
  readonly message: string;
};

export type RulesetCompileResult =
  | { readonly ok: true; readonly ruleset: CompiledRulesetV3 }
  | { readonly ok: false; readonly diagnostics: readonly RulesetDiagnostic[] };

export class RulesetCompileError extends Error {
  readonly diagnostics: readonly RulesetDiagnostic[];

  constructor(diagnostics: readonly RulesetDiagnostic[]) {
    const summary = diagnostics
      .map((d) => `${d.path || "<root>"} [${d.code}]: ${d.message}`)
      .join("; ");
    super(`Failed to compile ruleset: ${summary}`);
    this.name = "RulesetCompileError";
    this.diagnostics = Object.freeze(
      diagnostics.map((d) => Object.freeze({ ...d })),
    );
  }
}
