import { compileRulesetOrThrow, deepFreeze } from "./compile";
import {
  RULESET_SPEC_SCHEMA,
  type CompiledRulesetV3,
  type RulesetSpecV3,
} from "./types";

export const WEBSITE_48_V1_ID = "website-48-v1" as const;
export const TURNIER_48_V1_ID = "turnier-48-v1" as const;

export type PrimaryPackIdV3 = typeof WEBSITE_48_V1_ID | typeof TURNIER_48_V1_ID;

export const WEBSITE_48_V1_SPEC: RulesetSpecV3 = deepFreeze({
  schema: RULESET_SPEC_SCHEMA,
  id: WEBSITE_48_V1_ID,
  deckSize: 48,
  solos: {
    enabledFamilies: [
      "clubs",
      "spades",
      "hearts",
      "diamonds",
      "queens",
      "jacks",
      "fleischlos",
    ],
    reservationPrecedence: [
      "throw",
      "pflichtsolo",
      "lustsolo",
      "armut",
      "hochzeit",
    ],
    soloLeader: "forehand",
  },
  hochzeit: {
    enabled: true,
    findingRule: "first_foreign_color_trick",
    clarificationMaxTrick: 3,
    unresolvedFallback: "silent_solo",
    silentSoloEnabled: true,
  },
  armut: {
    enabled: true,
    maxTrumpsToDeclare: 3,
    exchangeCount: 3,
    mustOfferAllTrumps: true,
    noAcceptanceOutcome: "redeal",
  },
  trump: {
    dulleTieMode: "second_wins_except_last_trick",
    normalTrumpSuit: "D",
  },
  promotions: {
    schweineEnabled: true,
    schweineTiming: "on_first_play",
    superschweineEnabled: false,
    schweineInSolo: false,
  },
  announcements: {
    enabled: true,
    reKontraMinCards: 11,
    no90MinCards: 10,
    no60MinCards: 9,
    no30MinCards: 8,
    schwarzMinCards: 7,
    hochzeitShiftRule: "by_clarification_trick",
    pflichtansageOnNo90: true,
  },
  scoring: {
    specials: {
      fuchsGefangen: true,
      doppelkopf: true,
      karlchen: true,
      karlchenGefangen: false,
    },
    specialsInSolo: false,
    againstTheOldBonus: true,
    tie120Winner: "kontra_unless_no_announcements",
    soloMultiplier: 3,
  },
  redeals: {
    fiveNinesThrow: true,
    fiveKingsThrow: false,
    noTrumpThrow: false,
  },
  session: {
    bockEnabled: false,
    pflichtsoloEnabled: false,
    dealerRotation: "clockwise",
  },
});

export const TURNIER_48_V1_SPEC: RulesetSpecV3 = deepFreeze({
  ...WEBSITE_48_V1_SPEC,
  id: TURNIER_48_V1_ID,
  hochzeit: {
    ...WEBSITE_48_V1_SPEC.hochzeit,
    findingRule: "first_foreign_trick",
  },
  armut: {
    ...WEBSITE_48_V1_SPEC.armut,
    enabled: false,
  },
  trump: {
    ...WEBSITE_48_V1_SPEC.trump,
    dulleTieMode: "first_wins",
  },
  promotions: {
    schweineEnabled: false,
    schweineTiming: "disabled",
    superschweineEnabled: false,
    schweineInSolo: false,
  },
  announcements: {
    ...WEBSITE_48_V1_SPEC.announcements,
    pflichtansageOnNo90: false,
  },
  redeals: {
    fiveNinesThrow: false,
    fiveKingsThrow: false,
    noTrumpThrow: false,
  },
});

export const WEBSITE_48_V1: CompiledRulesetV3 =
  compileRulesetOrThrow(WEBSITE_48_V1_SPEC);

export const TURNIER_48_V1: CompiledRulesetV3 =
  compileRulesetOrThrow(TURNIER_48_V1_SPEC);

export const PRIMARY_PACKS_V3: Readonly<
  Record<PrimaryPackIdV3, CompiledRulesetV3>
> = deepFreeze({
  [WEBSITE_48_V1_ID]: WEBSITE_48_V1,
  [TURNIER_48_V1_ID]: TURNIER_48_V1,
});

export function getPrimaryPack(id: PrimaryPackIdV3): CompiledRulesetV3 {
  if (!Object.prototype.hasOwnProperty.call(PRIMARY_PACKS_V3, id)) {
    throw new Error(`Unknown primary ruleset pack id: "${String(id)}"`);
  }
  return PRIMARY_PACKS_V3[id];
}
