import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  CARD_POINTS_BY_RANK,
  cardPoints,
  classifyCard,
  compareTrickCards,
  createTrickState,
  doesCardBeat,
  evaluateTrickWinner,
  followCategory,
  isLegalPlay,
  isTrump,
  legalCardTypesForTrick,
  legalCardsForTrick,
  nonTrumpSuitRank,
  orderedTrumpTable,
  toCardTypeId,
  trickPoints,
  trumpRank,
  type CardMechanicsContextV3,
  type ContractKindV3,
  type TrickPlayV3,
} from "../../../src/lib/doppelkopf/v3/cards";
import {
  RANKS,
  SUITS,
  createDeck,
  type CardTypeId,
  type PhysicalCardId,
} from "../../../src/lib/doppelkopf/v3/prng/deck";
import type {
  CompiledTrumpConfigV3,
  DulleTieModeV3,
} from "../../../src/lib/doppelkopf/v3/rules/types";

const ALL_CARD_TYPES: readonly CardTypeId[] = SUITS.flatMap((suit) =>
  RANKS.map((rank) => `${suit}${rank}` as CardTypeId),
);

function makeTrumpConfig(
  overrides: Partial<CompiledTrumpConfigV3> = {},
): CompiledTrumpConfigV3 {
  return Object.freeze({
    deckSize: 48,
    dulleTieMode: "second_wins",
    normalTrumpSuit: "D",
    schweineEnabled: true,
    superschweineEnabled: true,
    schweineInSolo: true,
    ...overrides,
  });
}

function makeCtx(
  contract: ContractKindV3 = { type: "normal" },
  overrides: Partial<Omit<CardMechanicsContextV3, "contract">> = {},
): CardMechanicsContextV3 {
  return Object.freeze({
    contract,
    trumpConfig: makeTrumpConfig(),
    schweineActive: false,
    superschweineActive: false,
    isFinalTrick: false,
    ...overrides,
  });
}

describe("ENG3-005: Points and card input normalization", () => {
  it("normalizes CardTypeId and PhysicalCardId and rejects invalid inputs", () => {
    assert.equal(toCardTypeId("CQ"), "CQ");
    assert.equal(toCardTypeId("CQ#0"), "CQ");
    assert.equal(toCardTypeId("CQ#1"), "CQ");

    assert.throws(() => toCardTypeId("XX" as CardTypeId), RangeError);
    assert.throws(() => toCardTypeId("CQ#2" as PhysicalCardId), RangeError);
    assert.throws(() => toCardTypeId("" as CardTypeId), RangeError);
  });

  it("assigns exact Doppelkopf eye values for every rank", () => {
    assert.deepEqual(CARD_POINTS_BY_RANK, {
      A: 11,
      T: 10,
      K: 4,
      Q: 3,
      J: 2,
      "9": 0,
    });

    for (const suit of SUITS) {
      assert.equal(cardPoints(`${suit}A` as CardTypeId), 11);
      assert.equal(cardPoints(`${suit}T#0` as PhysicalCardId), 10);
      assert.equal(cardPoints(`${suit}K#1` as PhysicalCardId), 4);
      assert.equal(cardPoints(`${suit}Q` as CardTypeId), 3);
      assert.equal(cardPoints(`${suit}J#0` as PhysicalCardId), 2);
      assert.equal(cardPoints(`${suit}9#1` as PhysicalCardId), 0);
    }
  });

  it("totals exactly 240 eyes for both full 48-card and 40-card decks", () => {
    const deck48 = createDeck(48);
    const deck40 = createDeck(40);

    assert.equal(deck48.length, 48);
    assert.equal(deck40.length, 40);
    assert.equal(trickPoints(deck48), 240);
    assert.equal(trickPoints(deck40), 240);
    assert.equal(trickPoints([]), 0);
  });
});

describe("ENG3-005: Context validation (fail-closed)", () => {
  it("throws RangeError when superschweineActive is true without schweineActive", () => {
    const invalid = makeCtx(
      { type: "normal" },
      { schweineActive: false, superschweineActive: true },
    );
    assert.throws(() => orderedTrumpTable(invalid), RangeError);
    assert.throws(() => isTrump("DA", invalid), RangeError);
    assert.throws(
      () => legalCardsForTrick(["DA#0"], null, invalid),
      RangeError,
    );
    assert.throws(() => doesCardBeat("DA", "HT", "HT", invalid), RangeError);
  });

  it("throws RangeError when schweineActive is true with schweineEnabled=false", () => {
    const invalid = makeCtx(
      { type: "normal" },
      {
        trumpConfig: makeTrumpConfig({
          schweineEnabled: false,
          superschweineEnabled: false,
          schweineInSolo: false,
        }),
        schweineActive: true,
      },
    );
    assert.throws(() => orderedTrumpTable(invalid), RangeError);
  });

  it("throws RangeError when superschweineActive is true with superschweineEnabled=false or deckSize=40", () => {
    const disabledSuper = makeCtx(
      { type: "normal" },
      {
        trumpConfig: makeTrumpConfig({
          schweineEnabled: true,
          superschweineEnabled: false,
        }),
        schweineActive: true,
        superschweineActive: true,
      },
    );
    assert.throws(() => orderedTrumpTable(disabledSuper), RangeError);

    const deck40Super = makeCtx(
      { type: "normal" },
      {
        trumpConfig: makeTrumpConfig({
          deckSize: 40,
          schweineEnabled: true,
          superschweineEnabled: true,
        }),
        schweineActive: true,
        superschweineActive: true,
      },
    );
    assert.throws(() => orderedTrumpTable(deck40Super), RangeError);
  });

  it("throws RangeError when schweineActive is set in suit solo with schweineInSolo=false", () => {
    for (const family of ["clubs", "spades", "hearts", "diamonds"] as const) {
      const invalid = makeCtx(
        { type: "solo", family },
        {
          trumpConfig: makeTrumpConfig({ schweineInSolo: false }),
          schweineActive: true,
        },
      );
      assert.throws(() => orderedTrumpTable(invalid), RangeError);
    }
  });

  it("throws RangeError when schweineActive or superschweineActive is set in non-suit solos", () => {
    for (const family of ["queens", "jacks", "fleischlos"] as const) {
      const schweineOnly = makeCtx(
        { type: "solo", family },
        {
          trumpConfig: makeTrumpConfig({ schweineInSolo: true }),
          schweineActive: true,
        },
      );
      assert.throws(() => orderedTrumpTable(schweineOnly), RangeError);

      const superSchweine = makeCtx(
        { type: "solo", family },
        {
          trumpConfig: makeTrumpConfig({ schweineInSolo: true }),
          schweineActive: true,
          superschweineActive: true,
        },
      );
      assert.throws(() => orderedTrumpTable(superSchweine), RangeError);
    }
  });

  it("throws RangeError on unknown contract type or solo family", () => {
    const badContract = makeCtx({
      type: "unknown",
    } as unknown as ContractKindV3);
    assert.throws(() => orderedTrumpTable(badContract), RangeError);

    const badSolo = makeCtx({
      type: "solo",
      family: "aces",
    } as unknown as ContractKindV3);
    assert.throws(() => orderedTrumpTable(badSolo), RangeError);
  });

  it("memoizes frozen orderedTrumpTable entries while remaining fail-closed for invalid contexts", () => {
    const validA = makeCtx({ type: "normal" }, { schweineActive: true });
    const validB = makeCtx({ type: "normal" }, { schweineActive: true });

    const tableA = orderedTrumpTable(validA);
    const tableB = orderedTrumpTable(validB);
    assert.equal(tableA, tableB);
    assert.equal(Object.isFrozen(tableA), true);

    // Same cache key (48|normal|D|1|0) but invalid config must still throw RangeError
    const invalidSameKey = makeCtx(
      { type: "normal" },
      {
        trumpConfig: makeTrumpConfig({ schweineEnabled: false }),
        schweineActive: true,
      },
    );
    assert.throws(() => orderedTrumpTable(invalidSameKey), RangeError);
    assert.throws(() => isTrump("DA", invalidSameKey), RangeError);
    assert.throws(() => trumpRank("DA", invalidSameKey), RangeError);
    assert.throws(() => classifyCard("DA", invalidSameKey), RangeError);
  });
});

describe("ENG3-005: Table-driven trump ordering across every contract", () => {
  const NORMAL_TRUMPS: readonly CardTypeId[] = [
    "HT",
    "CQ",
    "SQ",
    "HQ",
    "DQ",
    "CJ",
    "SJ",
    "HJ",
    "DJ",
    "DA",
    "DT",
    "DK",
    "D9",
  ];

  const cases: ReadonlyArray<{
    readonly name: string;
    readonly ctx: CardMechanicsContextV3;
    readonly expectedTrumps: readonly CardTypeId[];
  }> = [
    {
      name: "normal",
      ctx: makeCtx({ type: "normal" }),
      expectedTrumps: NORMAL_TRUMPS,
    },
    {
      name: "hochzeit",
      ctx: makeCtx({ type: "hochzeit" }),
      expectedTrumps: NORMAL_TRUMPS,
    },
    {
      name: "armut",
      ctx: makeCtx({ type: "armut" }),
      expectedTrumps: NORMAL_TRUMPS,
    },
    {
      name: "normal with schweineActive",
      ctx: makeCtx({ type: "normal" }, { schweineActive: true }),
      expectedTrumps: [
        "DA",
        "HT",
        "CQ",
        "SQ",
        "HQ",
        "DQ",
        "CJ",
        "SJ",
        "HJ",
        "DJ",
        "DT",
        "DK",
        "D9",
      ],
    },
    {
      name: "normal with superschweineActive",
      ctx: makeCtx(
        { type: "normal" },
        { schweineActive: true, superschweineActive: true },
      ),
      expectedTrumps: [
        "D9",
        "DA",
        "HT",
        "CQ",
        "SQ",
        "HQ",
        "DQ",
        "CJ",
        "SJ",
        "HJ",
        "DJ",
        "DT",
        "DK",
      ],
    },
    {
      name: "solo: diamonds",
      ctx: makeCtx({ type: "solo", family: "diamonds" }),
      expectedTrumps: NORMAL_TRUMPS,
    },
    {
      name: "solo: diamonds with superschweineActive",
      ctx: makeCtx(
        { type: "solo", family: "diamonds" },
        { schweineActive: true, superschweineActive: true },
      ),
      expectedTrumps: [
        "D9",
        "DA",
        "HT",
        "CQ",
        "SQ",
        "HQ",
        "DQ",
        "CJ",
        "SJ",
        "HJ",
        "DJ",
        "DT",
        "DK",
      ],
    },
    {
      name: "solo: clubs",
      ctx: makeCtx({ type: "solo", family: "clubs" }),
      expectedTrumps: [
        "HT",
        "CQ",
        "SQ",
        "HQ",
        "DQ",
        "CJ",
        "SJ",
        "HJ",
        "DJ",
        "CA",
        "CT",
        "CK",
        "C9",
      ],
    },
    {
      name: "solo: clubs with schweineActive (promotes CA, DA stays non-trump)",
      ctx: makeCtx({ type: "solo", family: "clubs" }, { schweineActive: true }),
      expectedTrumps: [
        "CA",
        "HT",
        "CQ",
        "SQ",
        "HQ",
        "DQ",
        "CJ",
        "SJ",
        "HJ",
        "DJ",
        "CT",
        "CK",
        "C9",
      ],
    },
    {
      name: "solo: clubs with superschweineActive (promotes C9 > CA)",
      ctx: makeCtx(
        { type: "solo", family: "clubs" },
        { schweineActive: true, superschweineActive: true },
      ),
      expectedTrumps: [
        "C9",
        "CA",
        "HT",
        "CQ",
        "SQ",
        "HQ",
        "DQ",
        "CJ",
        "SJ",
        "HJ",
        "DJ",
        "CT",
        "CK",
      ],
    },
    {
      name: "solo: spades",
      ctx: makeCtx({ type: "solo", family: "spades" }),
      expectedTrumps: [
        "HT",
        "CQ",
        "SQ",
        "HQ",
        "DQ",
        "CJ",
        "SJ",
        "HJ",
        "DJ",
        "SA",
        "ST",
        "SK",
        "S9",
      ],
    },
    {
      name: "solo: spades with schweineActive (promotes SA, DA stays non-trump)",
      ctx: makeCtx(
        { type: "solo", family: "spades" },
        { schweineActive: true },
      ),
      expectedTrumps: [
        "SA",
        "HT",
        "CQ",
        "SQ",
        "HQ",
        "DQ",
        "CJ",
        "SJ",
        "HJ",
        "DJ",
        "ST",
        "SK",
        "S9",
      ],
    },
    {
      name: "solo: hearts (HT is Dulle, not duplicated)",
      ctx: makeCtx({ type: "solo", family: "hearts" }),
      expectedTrumps: [
        "HT",
        "CQ",
        "SQ",
        "HQ",
        "DQ",
        "CJ",
        "SJ",
        "HJ",
        "DJ",
        "HA",
        "HK",
        "H9",
      ],
    },
    {
      name: "solo: hearts with schweineActive (promotes HA, DA stays non-trump)",
      ctx: makeCtx(
        { type: "solo", family: "hearts" },
        { schweineActive: true },
      ),
      expectedTrumps: [
        "HA",
        "HT",
        "CQ",
        "SQ",
        "HQ",
        "DQ",
        "CJ",
        "SJ",
        "HJ",
        "DJ",
        "HK",
        "H9",
      ],
    },
    {
      name: "solo: queens",
      ctx: makeCtx({ type: "solo", family: "queens" }),
      expectedTrumps: ["CQ", "SQ", "HQ", "DQ"],
    },
    {
      name: "solo: jacks",
      ctx: makeCtx({ type: "solo", family: "jacks" }),
      expectedTrumps: ["CJ", "SJ", "HJ", "DJ"],
    },
    {
      name: "solo: fleischlos",
      ctx: makeCtx({ type: "solo", family: "fleischlos" }),
      expectedTrumps: [],
    },
  ];

  for (const tc of cases) {
    it(`orders trumps and non-trumps accurately for ${tc.name}`, () => {
      const table = orderedTrumpTable(tc.ctx);
      assert.deepEqual(table, tc.expectedTrumps);

      const expectedSet = new Set<CardTypeId>(tc.expectedTrumps);
      assert.equal(expectedSet.size, tc.expectedTrumps.length);

      // Verify strictly decreasing trumpRank across the ordered table.
      for (let i = 0; i < table.length; i++) {
        const card = table[i]!;
        assert.equal(isTrump(card, tc.ctx), true);
        assert.deepEqual(classifyCard(card, tc.ctx), { isTrump: true });
        assert.equal(nonTrumpSuitRank(card, tc.ctx), null);
        const rank = trumpRank(card, tc.ctx);
        assert.notEqual(rank, null);
        if (i > 0) {
          const prevRank = trumpRank(table[i - 1]!, tc.ctx)!;
          assert.ok(
            prevRank > rank!,
            `Expected ${table[i - 1]} (${prevRank}) > ${card} (${rank})`,
          );
        }
      }

      // Verify every non-trump card has null trumpRank and valid nonTrumpSuitRank.
      for (const card of ALL_CARD_TYPES) {
        if (!expectedSet.has(card)) {
          assert.equal(isTrump(card, tc.ctx), false);
          assert.deepEqual(classifyCard(card, tc.ctx), {
            isTrump: false,
            suit: card[0],
          });
          assert.equal(trumpRank(card, tc.ctx), null);
          const nRank = nonTrumpSuitRank(card, tc.ctx);
          assert.notEqual(nRank, null);
        }
      }
    });
  }

  it("orders non-trump ranks A > T > K > Q > J > 9 appropriately in each solo", () => {
    const fleischlos = makeCtx({ type: "solo", family: "fleischlos" });
    const fRanks = (["HA", "HT", "HK", "HQ", "HJ", "H9"] as const).map(
      (c) => nonTrumpSuitRank(c, fleischlos)!,
    );
    for (let i = 1; i < fRanks.length; i++) {
      assert.ok(fRanks[i - 1]! > fRanks[i]!);
    }

    const queens = makeCtx({ type: "solo", family: "queens" });
    const qRanks = (["HA", "HT", "HK", "HJ", "H9"] as const).map(
      (c) => nonTrumpSuitRank(c, queens)!,
    );
    for (let i = 1; i < qRanks.length; i++) {
      assert.ok(qRanks[i - 1]! > qRanks[i]!);
    }

    const jacks = makeCtx({ type: "solo", family: "jacks" });
    const jRanks = (["HA", "HT", "HK", "HQ", "H9"] as const).map(
      (c) => nonTrumpSuitRank(c, jacks)!,
    );
    for (let i = 1; i < jRanks.length; i++) {
      assert.ok(jRanks[i - 1]! > jRanks[i]!);
    }
  });

  it("omits 9s from orderedTrumpTable on 40-card decks", () => {
    const trumpConfig40 = makeTrumpConfig({
      deckSize: 40,
      superschweineEnabled: false,
    });

    const normal40 = orderedTrumpTable(
      makeCtx({ type: "normal" }, { trumpConfig: trumpConfig40 }),
    );
    assert.deepEqual(normal40, [
      "HT",
      "CQ",
      "SQ",
      "HQ",
      "DQ",
      "CJ",
      "SJ",
      "HJ",
      "DJ",
      "DA",
      "DT",
      "DK",
    ]);
    assert.equal(normal40.includes("D9"), false);

    const clubs40 = orderedTrumpTable(
      makeCtx(
        { type: "solo", family: "clubs" },
        { trumpConfig: trumpConfig40, schweineActive: true },
      ),
    );
    assert.deepEqual(clubs40, [
      "CA",
      "HT",
      "CQ",
      "SQ",
      "HQ",
      "DQ",
      "CJ",
      "SJ",
      "HJ",
      "DJ",
      "CT",
      "CK",
    ]);
    assert.equal(clubs40.includes("C9"), false);
  });
});

describe("ENG3-005: Exhaustive pairwise comparisons", () => {
  const contexts: ReadonlyArray<{
    readonly label: string;
    readonly ctx: CardMechanicsContextV3;
    readonly leads: readonly CardTypeId[];
  }> = [
    {
      label: "normal (second_wins)",
      ctx: makeCtx({ type: "normal" }),
      leads: ["CQ", "CA", "SA", "HA"],
    },
    {
      label: "normal with superschweine",
      ctx: makeCtx(
        { type: "normal" },
        { schweineActive: true, superschweineActive: true },
      ),
      leads: ["D9", "CA"],
    },
    {
      label: "hearts solo",
      ctx: makeCtx({ type: "solo", family: "hearts" }),
      leads: ["HA", "CA", "DA"],
    },
    {
      label: "queens solo",
      ctx: makeCtx({ type: "solo", family: "queens" }),
      leads: ["CQ", "HT", "DA"],
    },
    {
      label: "jacks solo",
      ctx: makeCtx({ type: "solo", family: "jacks" }),
      leads: ["CJ", "HT", "DA"],
    },
    {
      label: "fleischlos solo",
      ctx: makeCtx({ type: "solo", family: "fleischlos" }),
      leads: ["CA", "SA", "HT", "DA"],
    },
  ];

  for (const { label, ctx, leads } of contexts) {
    it(`satisfies antisymmetry, reflexivity, transitivity, and tie rules for ${label}`, () => {
      for (const lead of leads) {
        for (const a of ALL_CARD_TYPES) {
          assert.equal(compareTrickCards(a, a, lead, ctx), 0);

          const isDulleTie =
            a === "HT" &&
            isTrump("HT", ctx) &&
            (ctx.trumpConfig.dulleTieMode === "second_wins" ||
              (ctx.trumpConfig.dulleTieMode ===
                "second_wins_except_last_trick" &&
                !ctx.isFinalTrick));
          assert.equal(doesCardBeat(a, a, lead, ctx), isDulleTie);

          for (const b of ALL_CARD_TYPES) {
            const cmpAB = compareTrickCards(a, b, lead, ctx);
            const cmpBA = compareTrickCards(b, a, lead, ctx);
            assert.equal(cmpAB, cmpBA === 0 ? 0 : -cmpBA);

            if (a !== b) {
              assert.equal(doesCardBeat(a, b, lead, ctx), cmpAB > 0);
            }
          }
        }

        // Check transitivity on all triples
        for (const a of ALL_CARD_TYPES) {
          for (const b of ALL_CARD_TYPES) {
            if (compareTrickCards(a, b, lead, ctx) <= 0) continue;
            for (const c of ALL_CARD_TYPES) {
              if (compareTrickCards(b, c, lead, ctx) > 0) {
                assert.equal(compareTrickCards(a, c, lead, ctx), 1);
              }
            }
          }
        }
      }
    });
  }
});

describe("ENG3-005: Dulle tie regressions", () => {
  const modes: ReadonlyArray<{
    readonly mode: DulleTieModeV3;
    readonly isFinalTrick: boolean;
    readonly secondWins: boolean;
  }> = [
    { mode: "first_wins", isFinalTrick: false, secondWins: false },
    { mode: "first_wins", isFinalTrick: true, secondWins: false },
    { mode: "second_wins", isFinalTrick: false, secondWins: true },
    { mode: "second_wins", isFinalTrick: true, secondWins: true },
    {
      mode: "second_wins_except_last_trick",
      isFinalTrick: false,
      secondWins: true,
    },
    {
      mode: "second_wins_except_last_trick",
      isFinalTrick: true,
      secondWins: false,
    },
  ];

  for (const { mode, isFinalTrick, secondWins } of modes) {
    it(`handles dulleTieMode=${mode} when isFinalTrick=${isFinalTrick}`, () => {
      const ctx = makeCtx(
        { type: "normal" },
        {
          trumpConfig: makeTrumpConfig({ dulleTieMode: mode }),
          isFinalTrick,
        },
      );

      assert.equal(doesCardBeat("HT#1", "HT#0", "HT#0", ctx), secondWins);

      const plays: readonly TrickPlayV3[] = [
        { seat: 0, card: "CQ#0" },
        { seat: 1, card: "HT#0" },
        { seat: 2, card: "DJ#0" },
        { seat: 3, card: "HT#1" },
      ];
      const result = evaluateTrickWinner(plays, ctx);
      assert.equal(result.winner, secondWins ? 3 : 1);
      assert.equal(result.winningIndex, secondWins ? 3 : 1);
      assert.equal(result.winningCard, secondWins ? "HT#1" : "HT#0");
      assert.equal(result.points, 3 + 10 + 2 + 10);
    });
  }

  it("does NOT apply Dulle tie rules in queens, jacks, or fleischlos solos", () => {
    for (const family of ["queens", "jacks", "fleischlos"] as const) {
      const ctx = makeCtx(
        { type: "solo", family },
        {
          trumpConfig: makeTrumpConfig({ dulleTieMode: "second_wins" }),
          isFinalTrick: false,
        },
      );

      assert.equal(isTrump("HT", ctx), false);
      assert.equal(doesCardBeat("HT#1", "HT#0", "HT#0", ctx), false);

      const plays: readonly TrickPlayV3[] = [
        { seat: 0, card: "HT#0" },
        { seat: 1, card: "HT#1" },
        { seat: 2, card: "H9#0" },
        { seat: 3, card: "HK#0" },
      ];
      const result = evaluateTrickWinner(plays, ctx);
      assert.equal(result.winner, 0);
      assert.equal(result.winningCard, "HT#0");
    }
  });

  it("lets active Schweine beat both Dulles and Superschweine beat Schweine", () => {
    const schweineCtx = makeCtx(
      { type: "normal" },
      { schweineActive: true, superschweineActive: false },
    );
    const playsSchweine: readonly TrickPlayV3[] = [
      { seat: 0, card: "HT#0" },
      { seat: 1, card: "HT#1" },
      { seat: 2, card: "DA#0" },
      { seat: 3, card: "D9#0" },
    ];
    assert.equal(evaluateTrickWinner(playsSchweine, schweineCtx).winner, 2);

    const superCtx = makeCtx(
      { type: "normal" },
      { schweineActive: true, superschweineActive: true },
    );
    assert.equal(evaluateTrickWinner(playsSchweine, superCtx).winner, 3);
  });
});

describe("ENG3-005: Follow obligations and legal card filtering", () => {
  it("allows any card in hand when leading (leadCard === null)", () => {
    const hand: readonly PhysicalCardId[] = Object.freeze([
      "CQ#0",
      "HA#0",
      "SA#1",
      "D9#0",
    ]);
    const ctx = makeCtx({ type: "normal" });
    const legal = legalCardsForTrick(hand, null, ctx);
    assert.deepEqual(legal, hand);
    assert.notEqual(legal, hand);
  });

  it("enforces trump follow and treats HT as trump (not Heart) in normal play", () => {
    const hand: readonly PhysicalCardId[] = Object.freeze([
      "HT#0",
      "HA#0",
      "HK#0",
      "CA#0",
    ]);
    const ctx = makeCtx({ type: "normal" });

    assert.deepEqual(followCategory("CQ#0", ctx), { isTrump: true });
    assert.deepEqual(followCategory("H9#0", ctx), {
      isTrump: false,
      suit: "H",
    });

    // On trump lead: must play HT#0
    assert.deepEqual(legalCardsForTrick(hand, "DJ#0", ctx), ["HT#0"]);
    assert.equal(isLegalPlay("HT#0", hand, "DJ#0", ctx), true);
    assert.equal(isLegalPlay("HA#0", hand, "DJ#0", ctx), false);

    // On Heart lead: must play HA#0 or HK#0, NOT HT#0
    assert.deepEqual(legalCardsForTrick(hand, "H9#0", ctx), ["HA#0", "HK#0"]);
    assert.equal(isLegalPlay("HT#0", hand, "H9#0", ctx), false);
    assert.equal(isLegalPlay("HA#0", hand, "H9#0", ctx), true);

    // On Spade lead (void): any card is legal
    assert.deepEqual(legalCardsForTrick(hand, "SA#0", ctx), hand);
  });

  it("treats HT as non-trump Heart in fleischlos solo", () => {
    const hand: readonly PhysicalCardId[] = Object.freeze([
      "HT#0",
      "CQ#0",
      "CA#0",
    ]);
    const ctx = makeCtx({ type: "solo", family: "fleischlos" });

    assert.deepEqual(followCategory("H9#0", ctx), {
      isTrump: false,
      suit: "H",
    });
    assert.deepEqual(legalCardsForTrick(hand, "H9#0", ctx), ["HT#0"]);
    assert.equal(isLegalPlay("HT#0", hand, "H9#0", ctx), true);
    assert.equal(isLegalPlay("CQ#0", hand, "H9#0", ctx), false);
  });

  it("treats Diamonds as trump in normal play but non-trump Diamond suit in clubs solo", () => {
    const hand: readonly PhysicalCardId[] = Object.freeze([
      "DA#0",
      "CA#0",
      "SA#0",
    ]);

    const normalCtx = makeCtx({ type: "normal" });
    assert.deepEqual(legalCardsForTrick(hand, "CQ#0", normalCtx), ["DA#0"]);
    assert.deepEqual(legalCardsForTrick(hand, "CK#0", normalCtx), ["CA#0"]);

    const clubsSoloCtx = makeCtx({ type: "solo", family: "clubs" });
    // In clubs solo, CA is trump and DA is non-trump Diamond!
    assert.deepEqual(legalCardsForTrick(hand, "CQ#0", clubsSoloCtx), ["CA#0"]);
    assert.deepEqual(legalCardsForTrick(hand, "D9#0", clubsSoloCtx), ["DA#0"]);
  });

  it("deduplicates canonical card types in legalCardTypesForTrick and rejects cards not in hand", () => {
    const hand: readonly PhysicalCardId[] = Object.freeze([
      "CQ#0",
      "CQ#1",
      "DJ#1",
      "DJ#0",
      "CA#0",
    ]);
    const ctx = makeCtx({ type: "normal" });

    assert.deepEqual(legalCardsForTrick(hand, "HT#0", ctx), [
      "CQ#0",
      "CQ#1",
      "DJ#1",
      "DJ#0",
    ]);
    assert.deepEqual(legalCardTypesForTrick(hand, "HT#0", ctx), ["CQ", "DJ"]);
    assert.equal(isLegalPlay("SQ#0", hand, "HT#0", ctx), false);
  });
});

describe("ENG3-005: Physical copy exchangeability and mutation-free guarantees", () => {
  function swapCopy(card: PhysicalCardId): PhysicalCardId {
    return `${card.slice(0, 2)}#${card[3] === "0" ? "1" : "0"}` as PhysicalCardId;
  }

  it("treats physical copies #0 and #1 identically across all mechanics", () => {
    const ctx = makeCtx({ type: "normal" });

    for (const type of ALL_CARD_TYPES) {
      const c0 = `${type}#0` as PhysicalCardId;
      const c1 = `${type}#1` as PhysicalCardId;

      assert.equal(cardPoints(c0), cardPoints(c1));
      assert.equal(isTrump(c0, ctx), isTrump(c1, ctx));
      assert.deepEqual(classifyCard(c0, ctx), classifyCard(c1, ctx));
      assert.equal(trumpRank(c0, ctx), trumpRank(c1, ctx));
      assert.equal(nonTrumpSuitRank(c0, ctx), nonTrumpSuitRank(c1, ctx));
    }

    const plays0: readonly TrickPlayV3[] = [
      { seat: 1, card: "CA#0" },
      { seat: 2, card: "CT#0" },
      { seat: 3, card: "DJ#0" },
      { seat: 0, card: "CQ#0" },
    ];
    const plays1: readonly TrickPlayV3[] = plays0.map((p) => ({
      seat: p.seat,
      card: swapCopy(p.card),
    }));

    const eval0 = evaluateTrickWinner(plays0, ctx);
    const eval1 = evaluateTrickWinner(plays1, ctx);
    assert.equal(eval0.winner, eval1.winner);
    assert.equal(eval0.winningIndex, eval1.winningIndex);
    assert.equal(eval0.points, eval1.points);
    assert.equal(
      toCardTypeId(eval0.winningCard),
      toCardTypeId(eval1.winningCard),
    );

    const hand0: readonly PhysicalCardId[] = ["CQ#0", "DJ#0", "CA#0"];
    const hand1: readonly PhysicalCardId[] = hand0.map(swapCopy);
    assert.deepEqual(
      legalCardTypesForTrick(hand0, "HT#0", ctx),
      legalCardTypesForTrick(hand1, "HT#1", ctx),
    );
  });

  it("never mutates caller inputs", () => {
    const ctx = makeCtx({ type: "normal" });
    const hand = Object.freeze(["CQ#0", "CA#0", "HA#0"] as const);
    const legal = legalCardsForTrick(hand, null, ctx) as PhysicalCardId[];
    legal.push("D9#0");
    assert.deepEqual(hand, ["CQ#0", "CA#0", "HA#0"]);

    const plays = Object.freeze([
      Object.freeze({ seat: 0 as const, card: "CA#0" as PhysicalCardId }),
      Object.freeze({ seat: 1 as const, card: "CT#0" as PhysicalCardId }),
    ]);
    const state = createTrickState(0, 0, plays, ctx);
    assert.equal(state.winner, null);
    assert.equal(state.points, 21);
    assert.equal(Object.isFrozen(state), true);
    assert.equal(Object.isFrozen(state.plays), true);
  });
});

describe("ENG3-005: evaluateTrickWinner and createTrickState", () => {
  const ctx = makeCtx({ type: "normal" });

  it("evaluates off-suit non-trump discards as unable to beat lead suit", () => {
    const plays: readonly TrickPlayV3[] = [
      { seat: 2, card: "C9#0" },
      { seat: 3, card: "SA#0" },
      { seat: 0, card: "HA#0" },
      { seat: 1, card: "CK#0" },
    ];
    const result = evaluateTrickWinner(plays, ctx);
    assert.equal(result.winner, 1);
    assert.equal(result.winningIndex, 3);
    assert.equal(result.winningCard, "CK#0");
    assert.equal(result.points, 0 + 11 + 11 + 4);
  });

  it("enforces first-played tie breaking on identical non-Dulle cards", () => {
    const nonTrumpTie: readonly TrickPlayV3[] = [
      { seat: 0, card: "CA#0" },
      { seat: 1, card: "CA#1" },
      { seat: 2, card: "C9#0" },
      { seat: 3, card: "CK#0" },
    ];
    assert.equal(evaluateTrickWinner(nonTrumpTie, ctx).winner, 0);

    const trumpTie: readonly TrickPlayV3[] = [
      { seat: 0, card: "CQ#0" },
      { seat: 1, card: "CQ#1" },
      { seat: 2, card: "SQ#0" },
      { seat: 3, card: "DQ#0" },
    ];
    assert.equal(evaluateTrickWinner(trumpTie, ctx).winner, 0);
  });

  it("builds TrickStateV3 for empty, partial, and complete tricks and rejects invalid inputs", () => {
    const empty = createTrickState(0, 2, [], ctx);
    assert.deepEqual(empty, {
      trickIndex: 0,
      leader: 2,
      plays: [],
      winner: null,
      points: 0,
    });

    const partial = createTrickState(
      3,
      1,
      [
        { seat: 1, card: "HA#0" },
        { seat: 2, card: "HK#0" },
      ],
      ctx,
    );
    assert.equal(partial.winner, null);
    assert.equal(partial.points, 15);

    const full = createTrickState(
      3,
      1,
      [
        { seat: 1, card: "HA#0" },
        { seat: 2, card: "HK#0" },
        { seat: 3, card: "DJ#0" },
        { seat: 0, card: "H9#0" },
      ],
      ctx,
    );
    assert.equal(full.winner, 3);
    assert.equal(full.points, 17);

    assert.throws(() => evaluateTrickWinner([], ctx), RangeError);
    assert.throws(
      () =>
        evaluateTrickWinner(
          [
            { seat: 0, card: "CA#0" },
            { seat: 1, card: "CT#0" },
            { seat: 2, card: "CK#0" },
            { seat: 3, card: "C9#0" },
            { seat: 0, card: "SA#0" },
          ],
          ctx,
        ),
      RangeError,
    );
    assert.throws(() => createTrickState(-1, 0, [], ctx), RangeError);
    assert.throws(
      () => createTrickState(0, 1, [{ seat: 2, card: "CA#0" }], ctx),
      RangeError,
    );
  });
});
