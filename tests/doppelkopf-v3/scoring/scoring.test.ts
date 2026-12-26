import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type {
  ContractKindV3,
  TrickPlayV3,
  TrickStateV3,
} from "../../../src/lib/doppelkopf/v3/cards";
import type {
  Seat,
  SeatUtility,
} from "../../../src/lib/doppelkopf/v3/engine/contracts/core";
import {
  RULESET_SPEC_SCHEMA,
  compileRulesetOrThrow,
  type CompiledRulesetV3,
  type RulesetScoringSpecV3,
  type RulesetSpecV3,
} from "../../../src/lib/doppelkopf/v3/rules";
import {
  DEFAULT_FORFEIT_POINTS,
  computeSeatUtility,
  emptyPartyAnnouncements,
  settleHand,
  type PartyAnnouncementsV3,
  type ResolvedPartiesV3,
  type ScoreComponentKindV3,
  type SettlementResultV3,
} from "../../../src/lib/doppelkopf/v3/scoring";

function makeRuleset(
  scoringOverrides?: Partial<RulesetScoringSpecV3>,
  deckSize: 40 | 48 = 48,
): CompiledRulesetV3 {
  const baseScoring: RulesetScoringSpecV3 = {
    specials: {
      fuchsGefangen: true,
      doppelkopf: true,
      karlchen: true,
      karlchenGefangen: true,
    },
    specialsInSolo: false,
    againstTheOldBonus: true,
    tie120Winner: "kontra_unless_no_announcements",
    soloMultiplier: 3,
  };

  const spec: RulesetSpecV3 = {
    schema: RULESET_SPEC_SCHEMA,
    id: `scoring-test-${deckSize}`,
    deckSize,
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
      findingRule: "first_foreign_trick",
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
      superschweineEnabled: deckSize === 48,
      schweineInSolo: false,
    },
    announcements: {
      enabled: true,
      reKontraMinCards: deckSize === 48 ? 11 : 9,
      no90MinCards: deckSize === 48 ? 10 : 8,
      no60MinCards: deckSize === 48 ? 9 : 7,
      no30MinCards: deckSize === 48 ? 8 : 6,
      schwarzMinCards: deckSize === 48 ? 7 : 5,
      hochzeitShiftRule: "by_clarification_trick",
      pflichtansageOnNo90: true,
    },
    scoring: {
      ...baseScoring,
      ...scoringOverrides,
      specials: {
        ...baseScoring.specials,
        ...(scoringOverrides?.specials ?? {}),
      },
    },
    redeals: {
      fiveNinesThrow: deckSize === 48,
      fiveKingsThrow: false,
      noTrumpThrow: false,
    },
    session: {
      bockEnabled: false,
      pflichtsoloEnabled: false,
      dealerRotation: "clockwise",
    },
  };

  return compileRulesetOrThrow(spec);
}

const PARTIES_2V2: ResolvedPartiesV3 = {
  re: [0, 2],
  kontra: [1, 3],
  soloSeat: null,
};

const PARTIES_SOLO_SEAT1: ResolvedPartiesV3 = {
  re: [1],
  kontra: [0, 2, 3],
  soloSeat: 1,
};

const NORMAL_CONTRACT: ContractKindV3 = { type: "normal" };

function makeAnn(
  partial?: Partial<PartyAnnouncementsV3>,
): PartyAnnouncementsV3 {
  return {
    ...emptyPartyAnnouncements(),
    ...partial,
  };
}

/**
 * Builds a complete set of neutral tricks (no Fuchs, no Karlchen, no Doppelkopf >= 40)
 * summing to exactly 240 eyes, with exact eye totals and optional trick counts.
 */
function buildSyntheticTricks(
  reEyes: number,
  options?: {
    totalTricks?: number;
    reTrickCount?: number;
    reWinner?: Seat;
    kontraWinner?: Seat;
    overrides?: Record<
      number,
      {
        winner?: Seat;
        points?: number;
        plays?: readonly TrickPlayV3[];
      }
    >;
  },
): TrickStateV3[] {
  const totalTricks = options?.totalTricks ?? 12;
  const kontraEyes = 240 - reEyes;
  const reWinner: Seat = options?.reWinner ?? 0;
  const kontraWinner: Seat = options?.kontraWinner ?? 1;

  let reTrickCount = options?.reTrickCount;
  if (reTrickCount === undefined) {
    if (reEyes === 240) {
      reTrickCount = totalTricks;
    } else if (reEyes === 0) {
      reTrickCount = 0;
    } else {
      reTrickCount = Math.max(
        1,
        Math.min(totalTricks - 1, Math.round((reEyes / 240) * totalTricks)),
      );
    }
  }
  const kontraTrickCount = totalTricks - reTrickCount;

  const distribute = (total: number, count: number): number[] => {
    if (count === 0) {
      assert.equal(total, 0, "Cannot distribute non-zero eyes across 0 tricks");
      return [];
    }
    const base = Math.floor(total / count);
    const rem = total - base * count;
    const out: number[] = [];
    for (let i = 0; i < count; i++) {
      out.push(base + (i < rem ? 1 : 0));
    }
    return out;
  };

  const reDistribution = distribute(reEyes, reTrickCount);
  const koDistribution = distribute(kontraEyes, kontraTrickCount);

  const neutralPlays: readonly TrickPlayV3[] = [
    { seat: 0, card: "C9#1" },
    { seat: 1, card: "S9#1" },
    { seat: 2, card: "H9#1" },
    { seat: 3, card: "D9#1" },
  ];

  const tricks: TrickStateV3[] = [];
  for (let i = 0; i < reTrickCount; i++) {
    const ov = options?.overrides?.[i];
    tricks.push({
      trickIndex: i,
      leader: 0,
      plays: ov?.plays ?? neutralPlays,
      winner: ov?.winner ?? reWinner,
      points: ov?.points ?? reDistribution[i]!,
    });
  }
  for (let j = 0; j < kontraTrickCount; j++) {
    const idx = reTrickCount + j;
    const ov = options?.overrides?.[idx];
    tricks.push({
      trickIndex: idx,
      leader: 0,
      plays: ov?.plays ?? neutralPlays,
      winner: ov?.winner ?? kontraWinner,
      points: ov?.points ?? koDistribution[j]!,
    });
  }
  return tricks;
}

function assertZeroSum(utility: SeatUtility): void {
  const sum = utility[0] + utility[1] + utility[2] + utility[3];
  assert.equal(sum, 0, `Utility must be strictly zero-sum, got sum=${sum}`);
  for (const seat of [0, 1, 2, 3] as const) {
    assert.equal(
      Object.is(utility[seat], -0),
      false,
      `Utility for seat ${seat} must not be -0`,
    );
  }
}

function componentKinds(
  result: SettlementResultV3,
  beneficiary?: "re" | "kontra",
): ScoreComponentKindV3[] {
  return result.components
    .filter((c) => (beneficiary ? c.beneficiary === beneficiary : true))
    .map((c) => c.kind);
}

describe("ENG3-011: Authoritative Settlement and Seat Utility", () => {
  describe("margin thresholds and Schwarz", () => {
    const rules = makeRuleset();

    it("awards +1 game_won for Re at 121:119", () => {
      const res = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(121),
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });

      assert.equal(res.winner, "re");
      assert.equal(res.reEyes, 121);
      assert.equal(res.kontraEyes, 119);
      assert.equal(res.rePoints, 1);
      assert.equal(res.kontraPoints, 0);
      assert.equal(res.netValue, 1);
      assert.equal(res.isSolo, false);
      assert.deepEqual(componentKinds(res, "re"), ["game_won"]);
      assert.deepEqual(res.utility, { 0: 1, 1: -1, 2: 1, 3: -1 });
      assertZeroSum(res.utility);
    });

    it("awards under_90 at 151:89 (and NOT at 150:90)", () => {
      const at150 = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(150),
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });
      assert.deepEqual(componentKinds(at150, "re"), ["game_won"]);
      assert.equal(at150.netValue, 1);
      assertZeroSum(at150.utility);

      const at151 = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(151),
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });
      assert.deepEqual(componentKinds(at151, "re"), ["game_won", "under_90"]);
      assert.equal(at151.netValue, 2);
      assert.deepEqual(at151.utility, { 0: 2, 1: -2, 2: 2, 3: -2 });
      assertZeroSum(at151.utility);
    });

    it("awards under_60 at 181:59 (and NOT at 180:60)", () => {
      const at180 = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(180),
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });
      assert.deepEqual(componentKinds(at180, "re"), ["game_won", "under_90"]);
      assert.equal(at180.netValue, 2);

      const at181 = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(181),
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });
      assert.deepEqual(componentKinds(at181, "re"), [
        "game_won",
        "under_90",
        "under_60",
      ]);
      assert.equal(at181.netValue, 3);
      assertZeroSum(at181.utility);
    });

    it("awards under_30 at 211:29 (and NOT at 210:30)", () => {
      const at210 = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(210),
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });
      assert.deepEqual(componentKinds(at210, "re"), [
        "game_won",
        "under_90",
        "under_60",
      ]);
      assert.equal(at210.netValue, 3);

      const at211 = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(211),
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });
      assert.deepEqual(componentKinds(at211, "re"), [
        "game_won",
        "under_90",
        "under_60",
        "under_30",
      ]);
      assert.equal(at211.netValue, 4);
      assertZeroSum(at211.utility);
    });

    it("distinguishes true Schwarz (0 tricks) from 0 eyes with 1 trick", () => {
      // 240:0 eyes, Kontra won 0 tricks -> Schwarz (+5)
      const trueSchwarz = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(240, { reTrickCount: 12 }),
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });
      assert.equal(trueSchwarz.kontraEyes, 0);
      assert.equal(trueSchwarz.kontraTrickCount, 0);
      assert.deepEqual(componentKinds(trueSchwarz, "re"), [
        "game_won",
        "under_90",
        "under_60",
        "under_30",
        "schwarz",
      ]);
      assert.equal(trueSchwarz.netValue, 5);
      assertZeroSum(trueSchwarz.utility);

      // 240:0 eyes, Kontra won 1 trick (four 9s = 0 eyes) -> NOT Schwarz (+4)
      const zeroEyesOneTrick = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(240, { reTrickCount: 11 }),
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });
      assert.equal(zeroEyesOneTrick.kontraEyes, 0);
      assert.equal(zeroEyesOneTrick.kontraTrickCount, 1);
      assert.deepEqual(componentKinds(zeroEyesOneTrick, "re"), [
        "game_won",
        "under_90",
        "under_60",
        "under_30",
      ]);
      assert.equal(zeroEyesOneTrick.netValue, 4);
      assertZeroSum(zeroEyesOneTrick.utility);
    });
  });

  describe("120:120 tie handling", () => {
    const ddvRules = makeRuleset({
      tie120Winner: "kontra_unless_no_announcements",
    });
    const strictKontraRules = makeRuleset({ tie120Winner: "kontra" });

    it("Kontra wins 120:120 when neither side announces (+1 game_won, +1 against_the_old)", () => {
      for (const r of [ddvRules, strictKontraRules]) {
        const res = settleHand({
          rules: r,
          contract: NORMAL_CONTRACT,
          parties: PARTIES_2V2,
          tricks: buildSyntheticTricks(120),
          announcements: { re: makeAnn(), kontra: makeAnn() },
        });
        assert.equal(res.winner, "kontra");
        assert.equal(res.kontraPoints, 2);
        assert.equal(res.netValue, -2);
        assert.deepEqual(componentKinds(res, "kontra"), [
          "game_won",
          "against_the_old",
        ]);
        assert.deepEqual(res.utility, { 0: -2, 1: 2, 2: -2, 3: 2 });
        assertZeroSum(res.utility);
      }
    });

    it("Kontra wins 120:120 when only Re announced (+1 game_won, +2 re_announced, +1 against_the_old)", () => {
      const res = settleHand({
        rules: ddvRules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(120),
        announcements: { re: makeAnn({ announced: true }), kontra: makeAnn() },
      });
      assert.equal(res.winner, "kontra");
      assert.equal(res.kontraPoints, 4);
      assert.equal(res.netValue, -4);
      assert.deepEqual(componentKinds(res, "kontra"), [
        "game_won",
        "re_announced",
        "against_the_old",
      ]);
      assertZeroSum(res.utility);
    });

    it("Re wins 120:120 when only Kontra announced (+1 game_won, +2 kontra_announced)", () => {
      const res = settleHand({
        rules: ddvRules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(120),
        announcements: { re: makeAnn(), kontra: makeAnn({ announced: true }) },
      });
      assert.equal(res.winner, "re");
      assert.equal(res.rePoints, 3);
      assert.equal(res.netValue, 3);
      assert.deepEqual(componentKinds(res, "re"), [
        "game_won",
        "kontra_announced",
      ]);
      assertZeroSum(res.utility);
    });

    it("is a draw at 120:120 when both Re and Kontra announced under kontra_unless_no_announcements", () => {
      const res = settleHand({
        rules: ddvRules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(120),
        announcements: {
          re: makeAnn({ announced: true }),
          kontra: makeAnn({ announced: true }),
        },
      });
      assert.equal(res.winner, "draw");
      assert.equal(res.rePoints, 0);
      assert.equal(res.kontraPoints, 0);
      assert.equal(res.netValue, 0);
      assert.deepEqual(res.components, []);
      assert.deepEqual(res.utility, { 0: 0, 1: 0, 2: 0, 3: 0 });
      assertZeroSum(res.utility);
    });

    it("awards specials even on a 120:120 draw", () => {
      const tricks = buildSyntheticTricks(120, {
        overrides: {
          0: {
            winner: 0,
            points: 20,
            plays: [
              { seat: 0, card: "CQ#1" },
              { seat: 1, card: "DA#1" }, // Kontra's Fuchs caught by Re!
              { seat: 2, card: "D9#1" },
              { seat: 3, card: "D9#0" },
            ],
          },
        },
      });
      const res = settleHand({
        rules: ddvRules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks,
        announcements: {
          re: makeAnn({ announced: true }),
          kontra: makeAnn({ announced: true }),
        },
      });
      assert.equal(res.winner, "draw");
      assert.equal(res.rePoints, 1);
      assert.equal(res.kontraPoints, 0);
      assert.equal(res.netValue, 1);
      assert.deepEqual(componentKinds(res, "re"), ["fuchs_gefangen"]);
      assert.deepEqual(res.utility, { 0: 1, 1: -1, 2: 1, 3: -1 });
      assertZeroSum(res.utility);
    });

    it("Kontra wins 120:120 when both Re and Kontra announced under tie120Winner='kontra'", () => {
      const res = settleHand({
        rules: strictKontraRules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(120),
        announcements: {
          re: makeAnn({ announced: true }),
          kontra: makeAnn({ announced: true }),
        },
      });
      assert.equal(res.winner, "kontra");
      // game_won(1) + re_announced(2) + kontra_announced(2) + against_the_old(1) = 6
      assert.equal(res.kontraPoints, 6);
      assert.equal(res.netValue, -6);
      assertZeroSum(res.utility);
    });
  });

  describe("announcements, Absagen, and counter-thresholds", () => {
    const rules = makeRuleset();

    it("Re wins with Re + No90 at 151:89", () => {
      const res = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(151),
        announcements: {
          re: makeAnn({ announced: true, no90: true }),
          kontra: makeAnn(),
        },
      });
      assert.equal(res.winner, "re");
      // game_won(1) + under_90(1) + re_announced(2) + no_90_announced(1) = 5
      assert.equal(res.rePoints, 5);
      assert.equal(res.netValue, 5);
      assert.deepEqual(componentKinds(res, "re"), [
        "game_won",
        "under_90",
        "re_announced",
        "no_90_announced",
      ]);
      assertZeroSum(res.utility);
    });

    it("Re fails No90 at 150:90 -> Kontra wins without counter_threshold_120", () => {
      const res = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(150),
        announcements: {
          re: makeAnn({ announced: true, no90: true }),
          kontra: makeAnn(),
        },
      });
      assert.equal(res.winner, "kontra");
      // game_won(1) + re_announced(2) + no_90_announced(1) + against_the_old(1) = 5
      assert.equal(res.kontraPoints, 5);
      assert.equal(res.netValue, -5);
      assert.deepEqual(componentKinds(res, "kontra"), [
        "game_won",
        "re_announced",
        "no_90_announced",
        "against_the_old",
      ]);
      assertZeroSum(res.utility);
    });

    it("Re fails No90 at 120:120 -> Kontra wins AND earns counter_threshold_120", () => {
      const res = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(120),
        announcements: {
          re: makeAnn({ announced: true, no90: true }),
          kontra: makeAnn(),
        },
      });
      assert.equal(res.winner, "kontra");
      // game_won(1) + re_announced(2) + no_90_announced(1) + against_the_old(1) + counter_threshold_120(1) = 6
      assert.equal(res.kontraPoints, 6);
      assert.equal(res.netValue, -6);
      assert.deepEqual(componentKinds(res, "kontra"), [
        "game_won",
        "re_announced",
        "no_90_announced",
        "against_the_old",
        "counter_threshold_120",
      ]);
      assertZeroSum(res.utility);
    });

    it("Kontra wins with Kontra + No90 + No60 at 59:181", () => {
      const res = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(59),
        announcements: {
          re: makeAnn(),
          kontra: makeAnn({ announced: true, no90: true, no60: true }),
        },
      });
      assert.equal(res.winner, "kontra");
      // game_won(1) + under_90(1) + under_60(1) + kontra_announced(2) + no_90(1) + no_60(1) + against_the_old(1) = 8
      assert.equal(res.kontraPoints, 8);
      assert.equal(res.netValue, -8);
      assertZeroSum(res.utility);
    });

    it("scores each declared tier against its own threshold", () => {
      const result = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(180),
        announcements: {
          re: makeAnn({ announced: true, no90: true, no60: true }),
          kontra: makeAnn(),
        },
      });

      assert.equal(result.winner, "kontra");
      assert.ok(componentKinds(result, "re").includes("no_90_announced"));
      assert.ok(componentKinds(result, "kontra").includes("no_60_announced"));
      assertZeroSum(result.utility);
    });

    it("Kontra fails No60 at 95:145 -> Re wins and earns counter_threshold_90 (not 120)", () => {
      const res = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(95),
        announcements: {
          re: makeAnn(),
          kontra: makeAnn({ announced: true, no90: true, no60: true }),
        },
      });
      assert.equal(res.winner, "re");
      // game_won(1) + kontra_announced(2) + no_90(1) + no_60(1) + counter_threshold_90(1) = 6
      assert.equal(res.rePoints, 6);
      assert.equal(res.netValue, 6);
      assert.deepEqual(componentKinds(res, "re"), [
        "game_won",
        "kontra_announced",
        "no_90_announced",
        "no_60_announced",
        "counter_threshold_90",
      ]);
      assertZeroSum(res.utility);
    });

    it("awards counter_threshold_60 and counter_threshold_30 against No30 and Schwarz", () => {
      const res = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(180), // Kontra gets 60 eyes
        announcements: {
          re: makeAnn({
            announced: true,
            no90: true,
            no60: true,
            no30: true,
            schwarz: true,
          }),
          kontra: makeAnn(),
        },
      });
      assert.equal(res.winner, "kontra");
      // Kontra has 60 eyes -> >= 60 (counter_threshold_60) and >= 30 (counter_threshold_30), < 90 (no 90/120)
      const koKinds = componentKinds(res, "kontra");
      assert.ok(koKinds.includes("counter_threshold_60"));
      assert.ok(koKinds.includes("counter_threshold_30"));
      assert.ok(!koKinds.includes("counter_threshold_90"));
      assert.ok(!koKinds.includes("counter_threshold_120"));
      // Re met No90. Kontra earns the three missed tiers and both counter-thresholds.
      assert.equal(res.rePoints, 1);
      assert.equal(res.kontraPoints, 9);
      assertZeroSum(res.utility);
    });

    it("results in draw when both sides fail their Absagen, while still awarding counter-thresholds", () => {
      const res = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(120),
        announcements: {
          re: makeAnn({ announced: true, no90: true }),
          kontra: makeAnn({ announced: true, no90: true }),
        },
      });
      assert.equal(res.winner, "draw");
      // Each side earns one point for the opponent's missed No90 and one for reaching 120.
      assert.deepEqual(componentKinds(res, "re"), [
        "no_90_announced",
        "counter_threshold_120",
      ]);
      assert.deepEqual(componentKinds(res, "kontra"), [
        "no_90_announced",
        "counter_threshold_120",
      ]);
      assert.equal(res.rePoints, 2);
      assert.equal(res.kontraPoints, 2);
      assert.equal(res.netValue, 0);
      assert.deepEqual(res.utility, { 0: 0, 1: 0, 2: 0, 3: 0 });
      assertZeroSum(res.utility);
    });
  });

  describe("special points (Sonderpunkte) and toggle flags", () => {
    it("awards fuchs_gefangen, doppelkopf, karlchen, and karlchen_gefangen when enabled", () => {
      const rules = makeRuleset();
      const tricks = buildSyntheticTricks(130, {
        reTrickCount: 6,
        overrides: {
          // Trick 0 (Re wins): Kontra seat 1 plays DA#1, Re seat 2 plays DA#2 (only opponent's counts!)
          // Also 42 points -> Doppelkopf!
          0: {
            winner: 0,
            points: 42,
            plays: [
              { seat: 0, card: "CA#1" }, // 11
              { seat: 1, card: "DA#1" }, // 11 (caught Fuchs)
              { seat: 2, card: "DA#0" }, // 11 (partner's Fuchs - NOT caught)
              { seat: 3, card: "HT#1" }, // 10 -> wait, synthetic points=42
            ],
          },
          // Adjust trick 1 so Re total remains 130 (was 22*4+21*2=130; trick 0 was 22 -> +20 delta, so trick 1 = 2)
          1: {
            winner: 0,
            points: 2,
          },
          // Final trick (index 11, Kontra wins with CJ#1, catching Re's CJ#2!)
          11: {
            winner: 1,
            points: 18,
            plays: [
              { seat: 0, card: "CJ#0" }, // Re's Karlchen caught!
              { seat: 1, card: "CJ#1" }, // Kontra wins final trick with Karlchen!
              { seat: 2, card: "D9#1" },
              { seat: 3, card: "D9#0" },
            ],
          },
        },
      });

      const res = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks,
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });

      assert.equal(res.winner, "re");
      assert.deepEqual(componentKinds(res, "re"), [
        "game_won",
        "fuchs_gefangen",
        "doppelkopf",
      ]);
      assert.deepEqual(componentKinds(res, "kontra"), [
        "karlchen",
        "karlchen_gefangen",
      ]);
      assert.equal(res.rePoints, 3);
      assert.equal(res.kontraPoints, 2);
      assert.equal(res.netValue, 1);
      assert.deepEqual(res.utility, { 0: 1, 1: -1, 2: 1, 3: -1 });
      assertZeroSum(res.utility);
    });

    it("awards two fuchs_gefangen when both opponent Diamond Aces are caught in one trick", () => {
      const rules = makeRuleset();
      const tricks = buildSyntheticTricks(130, {
        reTrickCount: 6,
        overrides: {
          0: {
            winner: 0,
            points: 22,
            plays: [
              { seat: 0, card: "CQ#1" },
              { seat: 1, card: "DA#1" },
              { seat: 2, card: "D9#1" },
              { seat: 3, card: "DA#0" },
            ],
          },
        },
      });

      const res = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks,
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });

      const fuchsComponents = res.components.filter(
        (c) => c.kind === "fuchs_gefangen",
      );
      assert.equal(fuchsComponents.length, 2);
      assert.equal(fuchsComponents[0]!.trickIndex, 0);
      assert.equal(res.rePoints, 3); // game_won + 2 fuchs
      assertZeroSum(res.utility);
    });

    it("suppresses specials when individually disabled in ruleset", () => {
      const rules = makeRuleset({
        specials: {
          fuchsGefangen: false,
          doppelkopf: false,
          karlchen: false,
          karlchenGefangen: false,
        },
      });

      const tricks = buildSyntheticTricks(130, {
        reTrickCount: 6,
        overrides: {
          0: {
            winner: 0,
            points: 42,
            plays: [
              { seat: 0, card: "CQ#1" },
              { seat: 1, card: "DA#1" },
              { seat: 2, card: "D9#1" },
              { seat: 3, card: "D9#0" },
            ],
          },
          1: { winner: 0, points: 2 },
          11: {
            winner: 1,
            points: 18,
            plays: [
              { seat: 0, card: "CJ#0" },
              { seat: 1, card: "CJ#1" },
              { seat: 2, card: "D9#1" },
              { seat: 3, card: "D9#0" },
            ],
          },
        },
      });

      const res = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks,
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });

      assert.deepEqual(componentKinds(res), ["game_won"]);
      assert.equal(res.rePoints, 1);
      assert.equal(res.kontraPoints, 0);
      assertZeroSum(res.utility);
    });

    it("does NOT award Karlchen for CJ winning a non-final trick", () => {
      const rules = makeRuleset();
      const tricks = buildSyntheticTricks(130, {
        reTrickCount: 6,
        overrides: {
          0: {
            winner: 0,
            points: 22,
            plays: [
              { seat: 0, card: "CJ#1" },
              { seat: 1, card: "CJ#0" },
              { seat: 2, card: "D9#1" },
              { seat: 3, card: "D9#0" },
            ],
          },
        },
      });

      const res = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks,
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });

      assert.deepEqual(componentKinds(res), ["game_won"]);
    });

    it("suppresses fuchs_gefangen when schweineActive is true", () => {
      const rules = makeRuleset();
      const tricks = buildSyntheticTricks(130, {
        reTrickCount: 6,
        overrides: {
          0: {
            winner: 0,
            points: 42,
            plays: [
              { seat: 0, card: "D9#0" }, // e.g., Superschwein catches opponent's Schwein DA#1
              { seat: 1, card: "DA#1" },
              { seat: 2, card: "CA#0" },
              { seat: 3, card: "CT#0" },
            ],
          },
          1: { winner: 0, points: 2 },
        },
      });

      const res = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks,
        announcements: { re: makeAnn(), kontra: makeAnn() },
        schweineActive: true,
      });

      assert.deepEqual(componentKinds(res, "re"), ["game_won", "doppelkopf"]);
      assert.equal(res.rePoints, 2);
      assertZeroSum(res.utility);
    });
  });

  describe("1v3 solo settlement, sign reversal, and specialsInSolo", () => {
    it("gives soloist +3v and each defender -v when soloist wins", () => {
      const rules = makeRuleset({ specialsInSolo: false });
      const res = settleHand({
        rules,
        contract: { type: "solo", family: "queens" },
        parties: PARTIES_SOLO_SEAT1,
        tricks: buildSyntheticTricks(155, { reWinner: 1, kontraWinner: 0 }),
        announcements: { re: makeAnn({ announced: true }), kontra: makeAnn() },
      });

      assert.equal(res.isSolo, true);
      assert.equal(res.winner, "re");
      // game_won(1) + under_90(1) + re_announced(2) = 4
      assert.equal(res.rePoints, 4);
      assert.equal(res.netValue, 4);
      assert.deepEqual(res.utility, { 0: -4, 1: 12, 2: -4, 3: -4 });
      assertZeroSum(res.utility);
    });

    it("reverses sign (-3v soloist, +v defenders) when soloist loses and omits against_the_old", () => {
      const rules = makeRuleset({
        specialsInSolo: false,
        againstTheOldBonus: true,
      });
      const res = settleHand({
        rules,
        contract: { type: "solo", family: "clubs" },
        parties: PARTIES_SOLO_SEAT1,
        tricks: buildSyntheticTricks(85, { reWinner: 1, kontraWinner: 0 }),
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });

      assert.equal(res.isSolo, true);
      assert.equal(res.winner, "kontra");
      // game_won(1) + under_90(1) = 2 (NO against_the_old in solo!)
      assert.deepEqual(componentKinds(res, "kontra"), ["game_won", "under_90"]);
      assert.equal(res.kontraPoints, 2);
      assert.equal(res.netValue, -2);
      assert.deepEqual(res.utility, { 0: 2, 1: -6, 2: 2, 3: 2 });
      assertZeroSum(res.utility);
    });

    it("suppresses specials in solo when specialsInSolo=false and allows permitted specials when specialsInSolo=true", () => {
      const makeSoloTricks = (): TrickStateV3[] =>
        buildSyntheticTricks(130, {
          reTrickCount: 6,
          reWinner: 1,
          kontraWinner: 0,
          overrides: {
            0: {
              winner: 1,
              points: 42,
              plays: [
                { seat: 1, card: "CQ#1" },
                { seat: 0, card: "DA#1" }, // Defender's Diamond Ace
                { seat: 2, card: "D9#1" },
                { seat: 3, card: "D9#0" },
              ],
            },
            1: { winner: 1, points: 2 },
            11: {
              winner: 1,
              points: 18,
              plays: [
                { seat: 1, card: "CJ#1" },
                { seat: 0, card: "CJ#0" },
                { seat: 2, card: "D9#1" },
                { seat: 3, card: "D9#0" },
              ],
            },
          },
        });

      // specialsInSolo = false -> no specials even in diamonds solo
      const resDisabled = settleHand({
        rules: makeRuleset({ specialsInSolo: false }),
        contract: { type: "solo", family: "diamonds" },
        parties: PARTIES_SOLO_SEAT1,
        tricks: makeSoloTricks(),
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });
      assert.deepEqual(componentKinds(resDisabled), ["game_won"]);
      assertZeroSum(resDisabled.utility);

      // specialsInSolo = true + diamonds solo -> Fuchs, Doppelkopf, Karlchen, Karlchen gefangen all apply!
      const resDiamonds = settleHand({
        rules: makeRuleset({ specialsInSolo: true }),
        contract: { type: "solo", family: "diamonds" },
        parties: PARTIES_SOLO_SEAT1,
        tricks: makeSoloTricks(),
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });
      assert.deepEqual(componentKinds(resDiamonds, "re"), [
        "game_won",
        "fuchs_gefangen",
        "doppelkopf",
        "karlchen",
        "karlchen_gefangen",
      ]);
      assert.equal(resDiamonds.netValue, 5);
      assert.deepEqual(resDiamonds.utility, { 0: -5, 1: 15, 2: -5, 3: -5 });
      assertZeroSum(resDiamonds.utility);

      // specialsInSolo = true + queens solo -> ONLY Doppelkopf (no Fuchs, no Karlchen)
      const resQueens = settleHand({
        rules: makeRuleset({ specialsInSolo: true }),
        contract: { type: "solo", family: "queens" },
        parties: PARTIES_SOLO_SEAT1,
        tricks: makeSoloTricks(),
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });
      assert.deepEqual(componentKinds(resQueens, "re"), [
        "game_won",
        "doppelkopf",
      ]);
      assertZeroSum(resQueens.utility);

      // specialsInSolo = true + jacks solo -> Doppelkopf + Karlchen + Karlchen gefangen (NO Fuchs)
      const resJacks = settleHand({
        rules: makeRuleset({ specialsInSolo: true }),
        contract: { type: "solo", family: "jacks" },
        parties: PARTIES_SOLO_SEAT1,
        tricks: makeSoloTricks(),
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });
      assert.deepEqual(componentKinds(resJacks, "re"), [
        "game_won",
        "doppelkopf",
        "karlchen",
        "karlchen_gefangen",
      ]);
      assertZeroSum(resJacks.utility);

      // specialsInSolo = true + fleischlos -> ONLY Doppelkopf
      const resFleischlos = settleHand({
        rules: makeRuleset({ specialsInSolo: true }),
        contract: { type: "solo", family: "fleischlos" },
        parties: PARTIES_SOLO_SEAT1,
        tricks: makeSoloTricks(),
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });
      assert.deepEqual(componentKinds(resFleischlos, "re"), [
        "game_won",
        "doppelkopf",
      ]);
      assertZeroSum(resFleischlos.utility);
    });
  });

  describe("Hochzeit, Armut, againstTheOldBonus, and 40-card deck", () => {
    it("settles resolved Hochzeit and Armut as 2v2 with againstTheOldBonus toggle", () => {
      const rulesWithBonus = makeRuleset({ againstTheOldBonus: true });
      const rulesWithoutBonus = makeRuleset({ againstTheOldBonus: false });

      for (const contract of [
        { type: "hochzeit" } as const,
        { type: "armut" } as const,
      ]) {
        const withBonus = settleHand({
          rules: rulesWithBonus,
          contract,
          parties: PARTIES_2V2,
          tricks: buildSyntheticTricks(110),
          announcements: { re: makeAnn(), kontra: makeAnn() },
        });
        assert.equal(withBonus.winner, "kontra");
        assert.equal(withBonus.isSolo, false);
        assert.deepEqual(componentKinds(withBonus, "kontra"), [
          "game_won",
          "against_the_old",
        ]);
        assert.equal(withBonus.netValue, -2);
        assertZeroSum(withBonus.utility);

        const withoutBonus = settleHand({
          rules: rulesWithoutBonus,
          contract,
          parties: PARTIES_2V2,
          tricks: buildSyntheticTricks(110),
          announcements: { re: makeAnn(), kontra: makeAnn() },
        });
        assert.deepEqual(componentKinds(withoutBonus, "kontra"), ["game_won"]);
        assert.equal(withoutBonus.netValue, -1);
        assertZeroSum(withoutBonus.utility);
      }
    });

    it("settles unresolved Hochzeit (silent solo) as 1v3", () => {
      const rules = makeRuleset();
      const res = settleHand({
        rules,
        contract: { type: "hochzeit" },
        parties: PARTIES_SOLO_SEAT1,
        tricks: buildSyntheticTricks(140, { reWinner: 1, kontraWinner: 0 }),
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });
      assert.equal(res.isSolo, true);
      assert.equal(res.winner, "re");
      assert.deepEqual(res.utility, { 0: -1, 1: 3, 2: -1, 3: -1 });
      assertZeroSum(res.utility);
    });

    it("settles 40-card deck (10 tricks) accurately", () => {
      const rules40 = makeRuleset({}, 40);
      const res = settleHand({
        rules: rules40,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(160, { totalTricks: 10 }),
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });
      assert.equal(res.winner, "re");
      assert.equal(res.reEyes, 160);
      assert.equal(res.kontraEyes, 80);
      assert.equal(res.reTrickCount + res.kontraTrickCount, 10);
      assert.equal(res.netValue, 2);
      assertZeroSum(res.utility);
    });
  });

  describe("forfeit settlement", () => {
    const rules = makeRuleset();

    it("settles mid-hand forfeit by a Re seat in 2v2 with strict zero-sum utility", () => {
      const partialTricks: TrickStateV3[] = [
        {
          trickIndex: 0,
          leader: 0,
          plays: [
            { seat: 0, card: "CA#1" },
            { seat: 1, card: "C9#1" },
            { seat: 2, card: "C9#0" },
            { seat: 3, card: "CK#1" },
          ],
          winner: 0,
          points: 15,
        },
      ];

      const res = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: partialTricks,
        announcements: { re: makeAnn(), kontra: makeAnn() },
        forfeit: { forfeitingSeat: 2 },
      });

      assert.equal(res.winner, "kontra");
      assert.equal(res.reEyes, 15);
      assert.equal(res.kontraEyes, 0);
      assert.equal(res.reTrickCount, 1);
      assert.equal(res.kontraTrickCount, 0);
      assert.equal(res.kontraPoints, DEFAULT_FORFEIT_POINTS);
      assert.equal(res.netValue, -DEFAULT_FORFEIT_POINTS);
      assert.deepEqual(componentKinds(res, "kontra"), ["forfeit"]);
      assert.deepEqual(res.utility, { 0: -4, 1: 4, 2: -4, 3: 4 });
      assertZeroSum(res.utility);
    });

    it("settles solo forfeit with 3x multiplier and custom penaltyPoints", () => {
      const res = settleHand({
        rules,
        contract: { type: "solo", family: "hearts" },
        parties: PARTIES_SOLO_SEAT1,
        tricks: [],
        announcements: { re: makeAnn(), kontra: makeAnn() },
        forfeit: { forfeitingSeat: 1, penaltyPoints: 6 },
      });

      assert.equal(res.winner, "kontra");
      assert.equal(res.netValue, -6);
      assert.deepEqual(res.utility, { 0: 6, 1: -18, 2: 6, 3: 6 });
      assertZeroSum(res.utility);
    });
  });

  describe("validation and immutability", () => {
    const rules = makeRuleset();

    it("rejects wrong trick count when not forfeiting", () => {
      assert.throws(() => {
        settleHand({
          rules,
          contract: NORMAL_CONTRACT,
          parties: PARTIES_2V2,
          tricks: buildSyntheticTricks(120, { totalTricks: 10 }),
          announcements: { re: makeAnn(), kontra: makeAnn() },
        });
      }, /Expected 12 completed tricks/);
    });

    it("rejects eye sum != 240", () => {
      const tricks = buildSyntheticTricks(120);
      const badTricks = tricks.map((t, i) =>
        i === 0 ? { ...t, points: t.points + 1 } : t,
      );
      assert.throws(() => {
        settleHand({
          rules,
          contract: NORMAL_CONTRACT,
          parties: PARTIES_2V2,
          tricks: badTricks,
          announcements: { re: makeAnn(), kontra: makeAnn() },
        });
      }, /Total trick eyes must equal 240/);
    });

    it("rejects invalid party partition", () => {
      assert.throws(() => {
        computeSeatUtility(
          2,
          { re: [0, 1], kontra: [1, 2], soloSeat: null },
          3,
        );
      }, /Duplicate seat/);

      assert.throws(() => {
        computeSeatUtility(
          2,
          { re: [0], kontra: [1, 2, 3], soloSeat: null },
          3,
        );
      }, /Invalid resolved parties/);
    });

    it("returns frozen result, components, and utility", () => {
      const res = settleHand({
        rules,
        contract: NORMAL_CONTRACT,
        parties: PARTIES_2V2,
        tricks: buildSyntheticTricks(130),
        announcements: { re: makeAnn(), kontra: makeAnn() },
      });
      assert.equal(Object.isFrozen(res), true);
      assert.equal(Object.isFrozen(res.components), true);
      assert.equal(Object.isFrozen(res.components[0]), true);
      assert.equal(Object.isFrozen(res.utility), true);
    });
  });
});
