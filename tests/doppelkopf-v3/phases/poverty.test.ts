import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { canonicalSortCards } from "../../../src/lib/doppelkopf/v3/codec";
import type { Seat } from "../../../src/lib/doppelkopf/v3/engine/contracts/core";
import {
  assertHandInvariants,
  createInitialHandState,
  hashHandState,
  legalActionsForHand,
  transitionHand,
  type AuthoritativeHandStateV3,
  type PhaseHandlerRegistryV3,
} from "../../../src/lib/doppelkopf/v3/engine/kernel";
import {
  generateCanonicalExchangeSubsets,
  povertyAcceptancePhaseHandler,
  povertyExchangePhaseHandler,
} from "../../../src/lib/doppelkopf/v3/phases/poverty";
import {
  SEATS,
  createDeck,
  seatOrderFrom,
  type DeckSize,
  type PhysicalCardId,
} from "../../../src/lib/doppelkopf/v3/prng";
import {
  RULESET_SPEC_SCHEMA,
  compileRulesetOrThrow,
  deepFreeze,
  type CompiledRulesetV3,
  type RulesetSpecV3,
} from "../../../src/lib/doppelkopf/v3/rules";
import { createDealFromExplicitHands } from "../../../src/lib/doppelkopf/v3/testkit";

const POVERTY_REGISTRY: PhaseHandlerRegistryV3 = {
  poverty_exchange: povertyExchangePhaseHandler,
  poverty_acceptance: povertyAcceptancePhaseHandler,
};

function makeRuleset(
  deckSize: DeckSize,
  armutOverrides?: Partial<RulesetSpecV3["armut"]>,
): CompiledRulesetV3 {
  const is40 = deckSize === 40;
  const spec: RulesetSpecV3 = {
    schema: RULESET_SPEC_SCHEMA,
    id: is40 ? "turnier-40-poverty-test" : "turnier-48-poverty-test",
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
      ...armutOverrides,
    },
    trump: {
      dulleTieMode: "second_wins_except_last_trick",
      normalTrumpSuit: "D",
    },
    promotions: {
      schweineEnabled: true,
      schweineTiming: "on_first_play",
      superschweineEnabled: !is40,
      schweineInSolo: false,
    },
    announcements: {
      enabled: true,
      reKontraMinCards: is40 ? 9 : 11,
      no90MinCards: is40 ? 8 : 10,
      no60MinCards: is40 ? 7 : 9,
      no30MinCards: is40 ? 6 : 8,
      schwarzMinCards: is40 ? 5 : 7,
      hochzeitShiftRule: "by_clarification_trick",
      pflichtansageOnNo90: true,
    },
    scoring: {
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
    },
    redeals: {
      fiveNinesThrow: !is40,
      fiveKingsThrow: false,
      noTrumpThrow: false,
    },
    session: {
      bockEnabled: false,
      pflichtsoloEnabled: true,
      dealerRotation: "clockwise",
    },
  };
  return compileRulesetOrThrow(spec);
}

/**
 * Builds a deterministic deal where `armutSeat` receives `armutHand` and the
 * remaining cards of the deck are distributed evenly across the other 3 seats.
 */
function buildExplicitHandsWithArmut(
  deckSize: DeckSize,
  armutSeat: Seat,
  armutHand: readonly PhysicalCardId[],
): Readonly<Record<Seat, readonly PhysicalCardId[]>> {
  const fullDeck = createDeck(deckSize);
  const armutSet = new Set<PhysicalCardId>(armutHand);
  const remaining = fullDeck.filter((c) => !armutSet.has(c));
  const cardsPerSeat = deckSize / 4;

  assert.equal(
    armutHand.length,
    cardsPerSeat,
    `armutHand must have ${cardsPerSeat} cards`,
  );

  const hands: Record<Seat, PhysicalCardId[]> = {
    0: [],
    1: [],
    2: [],
    3: [],
  };
  hands[armutSeat] = [...armutHand];

  const otherSeats = SEATS.filter((s) => s !== armutSeat);
  for (let i = 0; i < otherSeats.length; i += 1) {
    const seat = otherSeats[i]!;
    hands[seat] = remaining.slice(i * cardsPerSeat, (i + 1) * cardsPerSeat);
  }

  return hands;
}

function createPovertyOfferState(options: {
  readonly deckSize: DeckSize;
  readonly armutSeat: Seat;
  readonly dealer?: Seat;
  readonly armutHand: readonly PhysicalCardId[];
  readonly armutOverrides?: Partial<RulesetSpecV3["armut"]>;
}): AuthoritativeHandStateV3 {
  const dealer = options.dealer ?? 0;
  const rules = makeRuleset(options.deckSize, options.armutOverrides);
  const hands = buildExplicitHandsWithArmut(
    options.deckSize,
    options.armutSeat,
    options.armutHand,
  );
  const deal = createDealFromExplicitHands({
    hands,
    dealer,
    deckSize: options.deckSize,
    seed: 42,
  });

  const initial = createInitialHandState({
    rules,
    seed: 42,
    dealer,
    dealOverride: deal,
  });

  // Candidate order: clockwise seats after armutSeat (excluding armutSeat).
  const candidateOrder = seatOrderFrom(options.armutSeat).slice(1);

  const povertyState: AuthoritativeHandStateV3 = deepFreeze({
    ...initial.state,
    phase: "poverty_exchange",
    activeSeat: options.armutSeat,
    contract: { type: "armut" },
    poverty: {
      armutSeat: options.armutSeat,
      partnerSeat: null,
      candidateOrder,
      rejectedSeats: [],
      offeredCards: [],
      returnedCards: [],
      trumpCountOffered: 0,
      exchangeStage: "awaiting_offer",
    },
  });

  assertHandInvariants(povertyState, "development");
  return povertyState;
}

describe("ENG3-008: generateCanonicalExchangeSubsets", () => {
  it("deduplicates identical physical copies into canonical CardTypeId multisets", () => {
    const hand: readonly PhysicalCardId[] = [
      "C9#0",
      "C9#1",
      "S9#0",
      "S9#1",
      "DJ#0",
    ];
    const subsets = generateCanonicalExchangeSubsets(hand, 3, ["DJ#0"]);

    assert.deepEqual(subsets, [
      ["C9", "C9", "DJ"],
      ["C9", "S9", "DJ"],
      ["S9", "S9", "DJ"],
    ]);
  });

  it("is invariant to input hand order", () => {
    const handA: readonly PhysicalCardId[] = [
      "DJ#0",
      "S9#1",
      "C9#0",
      "C9#1",
      "HK#0",
    ];
    const handB: readonly PhysicalCardId[] = [
      "HK#0",
      "C9#1",
      "DJ#0",
      "C9#0",
      "S9#1",
    ];

    assert.deepEqual(
      generateCanonicalExchangeSubsets(handA, 3, ["DJ#0"]),
      generateCanonicalExchangeSubsets(handB, 3, ["DJ#0"]),
    );
  });

  it("handles edge cases cleanly", () => {
    const hand: readonly PhysicalCardId[] = ["CA#0", "CK#0", "DJ#0"];

    assert.deepEqual(generateCanonicalExchangeSubsets(hand, 0), [[]]);
    assert.deepEqual(generateCanonicalExchangeSubsets(hand, 4), []);
    assert.deepEqual(generateCanonicalExchangeSubsets(hand, -1), []);
    assert.deepEqual(
      generateCanonicalExchangeSubsets(hand, 2, ["CA#0", "CK#0", "DJ#0"]),
      [],
    );
    assert.deepEqual(generateCanonicalExchangeSubsets(hand, 2, ["SA#0"]), []);
    assert.deepEqual(
      generateCanonicalExchangeSubsets(hand, 3, ["DJ#0", "CA#0", "CK#0"]),
      [["CA", "CK", "DJ"]],
    );
  });
});

describe("ENG3-008: Armut offer -> reject -> accept -> return flows", () => {
  it("executes full 48-card offer -> reject -> accept -> return with exact card conservation and private event scoping", () => {
    // Seat 1 is Armut with 2 normal-play trumps (DJ#0, DK#0) and 10 non-trumps
    // including duplicate C9#0/C9#1 and S9#0/S9#1.
    const armutHand: readonly PhysicalCardId[] = [
      "CA#0",
      "CT#0",
      "CK#0",
      "C9#0",
      "C9#1",
      "SA#0",
      "SK#0",
      "S9#0",
      "S9#1",
      "HA#0",
      "DJ#0",
      "DK#0",
    ];
    const state0 = createPovertyOfferState({
      deckSize: 48,
      armutSeat: 1,
      dealer: 0, // openingSeat = 1
      armutHand,
    });

    // Stage 1: legalActions must deduplicate identical card types and enforce all trumps
    const offerActions = legalActionsForHand(state0, POVERTY_REGISTRY);
    assert.ok(offerActions.length > 0);
    const offerActionIds = new Set(offerActions.map((a) => a.actionId));
    assert.equal(
      offerActionIds.size,
      offerActions.length,
      "All offer actionIds must be unique",
    );
    for (const legal of offerActions) {
      assert.equal(legal.action.type, "poverty_offer");
      assert.equal(legal.action.cards.length, 3);
      assert.ok(legal.action.cards.includes("DJ"));
      assert.ok(legal.action.cards.includes("DK"));
      assert.equal(
        legal.actionId,
        `poverty:offer:${legal.action.cards.join(",")}`,
      );
    }

    // Armut offers ["C9", "DJ", "DK"] -> must deterministically resolve C9 to C9#0
    const offerRes = transitionHand(
      state0,
      1,
      { type: "poverty_offer", cards: ["C9", "DJ", "DK"] },
      POVERTY_REGISTRY,
    );
    assert.equal(offerRes.accepted, true);
    if (!offerRes.accepted) return;

    const state1 = offerRes.state;
    assert.equal(state1.phase, "poverty_acceptance");
    assert.equal(state1.activeSeat, 2); // candidateOrder = [2, 3, 0]
    assert.equal(state1.hands[1].length, 9);
    assert.deepEqual(state1.poverty.offeredCards, ["C9#0", "DK#0", "DJ#0"]);
    assert.equal(state1.poverty.trumpCountOffered, 2);
    assert.equal(state1.poverty.exchangeStage, "awaiting_acceptance");
    assert.deepEqual(offerRes.publicEvents, [
      { type: "poverty_offered", seat: 1, trumpCount: 2 },
      { type: "phase_changed", phase: "poverty_acceptance" },
    ]);
    // Private events only to armutSeat (seat 1)
    assert.deepEqual(Object.keys(offerRes.privateEvents), ["1"]);
    assert.deepEqual(offerRes.privateEvents[1], [
      { type: "cards_given", cards: ["C9#0", "DK#0", "DJ#0"] },
    ]);

    // Stage 2a: Candidate 2 rejects
    const acceptActions = legalActionsForHand(state1, POVERTY_REGISTRY);
    assert.deepEqual(acceptActions, [
      { actionId: "poverty:accept", action: { type: "poverty_accept" } },
      { actionId: "poverty:reject", action: { type: "poverty_reject" } },
    ]);

    const rejectRes = transitionHand(
      state1,
      2,
      { type: "poverty_reject" },
      POVERTY_REGISTRY,
    );
    assert.equal(rejectRes.accepted, true);
    if (!rejectRes.accepted) return;

    const state2 = rejectRes.state;
    assert.equal(state2.phase, "poverty_acceptance");
    assert.equal(state2.activeSeat, 3);
    assert.deepEqual(state2.poverty.rejectedSeats, [2]);
    assert.deepEqual(rejectRes.publicEvents, [
      { type: "poverty_rejected", seat: 2 },
    ]);
    assert.deepEqual(rejectRes.privateEvents, {});

    // Stage 2b: Candidate 3 accepts
    const acceptRes = transitionHand(
      state2,
      3,
      { type: "poverty_accept" },
      POVERTY_REGISTRY,
    );
    assert.equal(acceptRes.accepted, true);
    if (!acceptRes.accepted) return;

    const state3 = acceptRes.state;
    assert.equal(state3.phase, "poverty_exchange");
    assert.equal(state3.activeSeat, 3);
    assert.equal(state3.hands[3].length, 15); // 12 + 3
    assert.equal(state3.hands[1].length, 9);
    assert.deepEqual(state3.poverty.offeredCards, []);
    assert.equal(state3.poverty.partnerSeat, 3);
    assert.equal(state3.poverty.exchangeStage, "awaiting_return");
    assert.deepEqual(state3.parties, {
      type: "resolved",
      re: [1, 3],
      kontra: [0, 2],
    });
    assert.deepEqual(acceptRes.publicEvents, [
      { type: "poverty_accepted", seat: 3 },
      { type: "phase_changed", phase: "poverty_exchange" },
    ]);
    // Private events only to partnerSeat (seat 3); never to Kontra seats (0, 2)
    assert.deepEqual(Object.keys(acceptRes.privateEvents), ["3"]);
    assert.deepEqual(acceptRes.privateEvents[3], [
      { type: "cards_received", cards: ["C9#0", "DK#0", "DJ#0"] },
    ]);

    // Stage 3: Partner 3 returns 3 cards
    const returnActions = legalActionsForHand(state3, POVERTY_REGISTRY);
    assert.ok(returnActions.length > 0);
    const returnActionIds = new Set(returnActions.map((a) => a.actionId));
    assert.equal(returnActionIds.size, returnActions.length);
    for (const legal of returnActions) {
      assert.equal(legal.action.type, "poverty_return");
      assert.equal(legal.action.cards.length, 3);
      assert.equal(
        legal.actionId,
        `poverty:return:${legal.action.cards.join(",")}`,
      );
    }

    const chosenReturn = state3.hands[3].slice(0, 3);
    const returnRes = transitionHand(
      state3,
      3,
      { type: "poverty_return", cards: chosenReturn },
      POVERTY_REGISTRY,
    );
    assert.equal(returnRes.accepted, true);
    if (!returnRes.accepted) return;

    const state4 = returnRes.state;
    assert.equal(state4.phase, "play");
    assert.equal(state4.activeSeat, state4.openingSeat);
    for (const s of SEATS) {
      assert.equal(state4.hands[s].length, 12);
    }
    const sortedReturned = canonicalSortCards(chosenReturn);
    assert.deepEqual(state4.poverty.returnedCards, sortedReturned);
    assert.equal(state4.poverty.exchangeStage, "completed");
    assert.deepEqual(returnRes.publicEvents, [
      { type: "poverty_returned", seat: 3 },
      { type: "phase_changed", phase: "play" },
    ]);

    // Private events only to partner (3) and armut (1); Kontra (0, 2) get nothing
    assert.deepEqual(Object.keys(returnRes.privateEvents).sort(), ["1", "3"]);
    assert.deepEqual(returnRes.privateEvents[3], [
      { type: "cards_given", cards: sortedReturned },
    ]);
    assert.deepEqual(returnRes.privateEvents[1], [
      { type: "cards_received", cards: sortedReturned },
    ]);

    // Kontra seats (0 and 2) must only have their initial cards_dealt private event
    assert.equal(state4.privateEventLog[0].length, 1);
    assert.equal(state4.privateEventLog[0][0]?.type, "cards_dealt");
    assert.equal(state4.privateEventLog[2].length, 1);
    assert.equal(state4.privateEventLog[2][0]?.type, "cards_dealt");
  });

  it("executes full 40-card poverty exchange with hand capacities 10 -> 7/13 -> 10/10", () => {
    // 40-card deck has no 9s; armutSeat = 2 holds 1 trump (DA#0) + 9 non-trumps
    const armutHand: readonly PhysicalCardId[] = [
      "CA#0",
      "CA#1",
      "CT#0",
      "CK#0",
      "SA#0",
      "ST#0",
      "SK#0",
      "HA#0",
      "HK#0",
      "DA#0",
    ];
    const state0 = createPovertyOfferState({
      deckSize: 40,
      armutSeat: 2,
      dealer: 2, // openingSeat = 3
      armutHand,
    });

    // Offer using CardTypeIds (duplicate CA)
    const offerRes = transitionHand(
      state0,
      2,
      { type: "poverty_offer", cards: ["CA", "CA", "DA"] },
      POVERTY_REGISTRY,
    );
    assert.equal(offerRes.accepted, true);
    if (!offerRes.accepted) return;
    assert.equal(offerRes.state.hands[2].length, 7);
    assert.deepEqual(offerRes.state.poverty.offeredCards, [
      "CA#0",
      "CA#1",
      "DA#0",
    ]);
    assert.equal(offerRes.state.poverty.trumpCountOffered, 1);

    // Candidate 3 accepts immediately
    const acceptRes = transitionHand(
      offerRes.state,
      3,
      { type: "poverty_accept" },
      POVERTY_REGISTRY,
    );
    assert.equal(acceptRes.accepted, true);
    if (!acceptRes.accepted) return;
    assert.equal(acceptRes.state.hands[3].length, 13);
    assert.deepEqual(acceptRes.state.parties, {
      type: "resolved",
      re: [2, 3],
      kontra: [0, 1],
    });

    // Partner 3 returns via canonical CardTypeId legal action
    const returnActions = legalActionsForHand(
      acceptRes.state,
      POVERTY_REGISTRY,
    );
    assert.ok(returnActions.length > 0);
    const chosenAction = returnActions[0]!.action;
    const returnRes = transitionHand(
      acceptRes.state,
      3,
      chosenAction,
      POVERTY_REGISTRY,
    );
    assert.equal(returnRes.accepted, true);
    if (!returnRes.accepted) return;

    assert.equal(returnRes.state.phase, "play");
    assert.equal(returnRes.state.activeSeat, 3); // openingSeat
    for (const s of SEATS) {
      assert.equal(returnRes.state.hands[s].length, 10);
    }
  });
});

describe("ENG3-008: All-reject flows", () => {
  const armutHand48: readonly PhysicalCardId[] = [
    "CA#0",
    "CT#0",
    "CK#0",
    "C9#0",
    "C9#1",
    "SA#0",
    "SK#0",
    "S9#0",
    "S9#1",
    "HA#0",
    "DJ#0",
    "DK#0",
  ];

  it("transitions to redeal completed hand when all candidates reject and noAcceptanceOutcome === 'redeal'", () => {
    const state0 = createPovertyOfferState({
      deckSize: 48,
      armutSeat: 0,
      dealer: 3, // openingSeat = 0
      armutHand: armutHand48,
      armutOverrides: { noAcceptanceOutcome: "redeal" },
    });
    const originalArmutHand = state0.hands[0];

    const offerRes = transitionHand(
      state0,
      0,
      { type: "poverty_offer", cards: ["C9", "DJ", "DK"] },
      POVERTY_REGISTRY,
    );
    assert.equal(offerRes.accepted, true);
    if (!offerRes.accepted) return;

    const r1 = transitionHand(
      offerRes.state,
      1,
      { type: "poverty_reject" },
      POVERTY_REGISTRY,
    );
    assert.equal(r1.accepted, true);
    if (!r1.accepted) return;

    const r2 = transitionHand(
      r1.state,
      2,
      { type: "poverty_reject" },
      POVERTY_REGISTRY,
    );
    assert.equal(r2.accepted, true);
    if (!r2.accepted) return;

    const r3 = transitionHand(
      r2.state,
      3,
      { type: "poverty_reject" },
      POVERTY_REGISTRY,
    );
    assert.equal(r3.accepted, true);
    if (!r3.accepted) return;

    const finalState = r3.state;
    assert.equal(finalState.phase, "completed");
    assert.equal(finalState.activeSeat, null);
    assert.deepEqual(finalState.hands[0], originalArmutHand);
    assert.deepEqual(finalState.poverty.offeredCards, []);
    assert.deepEqual(finalState.poverty.rejectedSeats, [1, 2, 3]);
    assert.equal(finalState.poverty.exchangeStage, "completed");
    assert.deepEqual(finalState.outcome, {
      type: "redeal",
      reason: "armut_no_acceptance",
      initiatorSeat: 0,
    });
    assert.deepEqual(r3.publicEvents, [
      { type: "poverty_rejected", seat: 3 },
      { type: "phase_changed", phase: "completed" },
    ]);
  });

  it("transitions to forced normal play with recomputed Club Queen parties when noAcceptanceOutcome === 'forced_normal'", () => {
    const state0 = createPovertyOfferState({
      deckSize: 48,
      armutSeat: 0,
      dealer: 1, // openingSeat = 2
      armutHand: armutHand48,
      armutOverrides: { noAcceptanceOutcome: "forced_normal" },
    });
    const originalArmutHand = state0.hands[0];

    // Expected Club Queen holders from the full hands
    const expectedRe = SEATS.filter(
      (s) =>
        state0.hands[s].includes("CQ#0") || state0.hands[s].includes("CQ#1"),
    );
    const expectedKontra = SEATS.filter((s) => !expectedRe.includes(s));

    const offerRes = transitionHand(
      state0,
      0,
      { type: "poverty_offer", cards: ["C9", "DJ", "DK"] },
      POVERTY_REGISTRY,
    );
    assert.equal(offerRes.accepted, true);
    if (!offerRes.accepted) return;

    let current = offerRes.state;
    let lastResult = offerRes;
    for (const candidate of [1, 2, 3] as const) {
      const res = transitionHand(
        current,
        candidate,
        { type: "poverty_reject" },
        POVERTY_REGISTRY,
      );
      assert.equal(res.accepted, true);
      if (!res.accepted) return;
      current = res.state;
      lastResult = res;
    }

    assert.equal(current.phase, "play");
    assert.equal(current.activeSeat, 2); // openingSeat
    assert.deepEqual(current.contract, { type: "normal" });
    assert.deepEqual(current.hands[0], originalArmutHand);
    assert.deepEqual(current.poverty.offeredCards, []);
    assert.equal(current.poverty.exchangeStage, "completed");
    if (expectedRe.length === 1) {
      const cqSeat = expectedRe[0]!;
      assert.deepEqual(current.parties, {
        type: "resolved",
        re: [cqSeat],
        kontra: expectedKontra,
        soloSeat: cqSeat,
      });
      assert.deepEqual(current.hochzeit, {
        hochzeitSeat: cqSeat,
        clarified: true,
        clarificationTrickIndex: null,
        partnerSeat: null,
        silentSolo: true,
      });
    } else {
      assert.deepEqual(current.parties, {
        type: "resolved",
        re: expectedRe,
        kontra: expectedKontra,
      });
      assert.equal(current.hochzeit.silentSolo, false);
    }
    assert.deepEqual(lastResult.publicEvents, [
      { type: "poverty_rejected", seat: 3 },
      { type: "phase_changed", phase: "play" },
    ]);
    assert.deepEqual(lastResult.privateEvents, {
      0: [{ type: "cards_received", cards: ["C9#0", "DK#0", "DJ#0"] }],
    });
  });
});

describe("ENG3-008: Invalid offer/return rejections and atomic rollback", () => {
  const armutHand: readonly PhysicalCardId[] = [
    "CA#0",
    "CT#0",
    "CK#0",
    "C9#0",
    "C9#1",
    "SA#0",
    "SK#0",
    "S9#0",
    "S9#1",
    "HA#0",
    "DJ#0",
    "DK#0",
  ];

  it("rejects short, overlong, duplicate, wrong-owner, malformed, and missing-trump offers without mutating state", () => {
    const state = createPovertyOfferState({
      deckSize: 48,
      armutSeat: 1,
      armutHand,
    });
    const hashBefore = hashHandState(state);
    const otherSeatCard = state.hands[2][0]!;

    const invalidCases: readonly {
      readonly name: string;
      readonly action: unknown;
      readonly expectedReason: string;
    }[] = [
      {
        name: "short offer (2 cards)",
        action: { type: "poverty_offer", cards: ["DJ", "DK"] },
        expectedReason: "rule_violation",
      },
      {
        name: "overlong offer (4 cards)",
        action: { type: "poverty_offer", cards: ["DJ", "DK", "C9", "S9"] },
        expectedReason: "rule_violation",
      },
      {
        name: "duplicate physical card",
        action: { type: "poverty_offer", cards: ["DJ#0", "DJ#0", "DK#0"] },
        expectedReason: "rule_violation",
      },
      {
        name: "insufficient card type multiplicity",
        action: { type: "poverty_offer", cards: ["CA", "CA", "DJ"] },
        expectedReason: "rule_violation",
      },
      {
        name: "wrong-owner physical card",
        action: {
          type: "poverty_offer",
          cards: ["DJ#0", "DK#0", otherSeatCard],
        },
        expectedReason: "rule_violation",
      },
      {
        name: "malformed card id",
        action: { type: "poverty_offer", cards: ["DJ", "DK", "ZZ"] },
        expectedReason: "malformed_action",
      },
      {
        name: "missing required trump when mustOfferAllTrumps is true",
        action: { type: "poverty_offer", cards: ["DJ", "C9", "S9"] },
        expectedReason: "rule_violation",
      },
      {
        name: "poverty_return during awaiting_offer stage",
        action: { type: "poverty_return", cards: ["DJ", "DK", "C9"] },
        expectedReason: "wrong_phase",
      },
    ];

    for (const tc of invalidCases) {
      const res = transitionHand(state, 1, tc.action, POVERTY_REGISTRY);
      assert.equal(res.accepted, false, `Expected rejection for: ${tc.name}`);
      if (!res.accepted) {
        assert.equal(res.reason, tc.expectedReason, `Case: ${tc.name}`);
      }
      assert.equal(
        hashHandState(state),
        hashBefore,
        `State hash mutated on rejection: ${tc.name}`,
      );
    }
  });

  it("allows offering fewer trumps when mustOfferAllTrumps is false", () => {
    const state = createPovertyOfferState({
      deckSize: 48,
      armutSeat: 1,
      armutHand,
      armutOverrides: { mustOfferAllTrumps: false },
    });

    const res = transitionHand(
      state,
      1,
      { type: "poverty_offer", cards: ["C9", "S9", "HA"] },
      POVERTY_REGISTRY,
    );
    assert.equal(res.accepted, true);
    if (!res.accepted) return;
    assert.equal(res.state.poverty.trumpCountOffered, 0);
  });

  it("rejects invalid poverty_return actions and preserves state hash", () => {
    const state0 = createPovertyOfferState({
      deckSize: 48,
      armutSeat: 1,
      armutHand,
    });
    const offerRes = transitionHand(
      state0,
      1,
      { type: "poverty_offer", cards: ["C9", "DJ", "DK"] },
      POVERTY_REGISTRY,
    );
    assert.equal(offerRes.accepted, true);
    if (!offerRes.accepted) return;

    const acceptRes = transitionHand(
      offerRes.state,
      2,
      { type: "poverty_accept" },
      POVERTY_REGISTRY,
    );
    assert.equal(acceptRes.accepted, true);
    if (!acceptRes.accepted) return;

    const returnState = acceptRes.state;
    const hashBefore = hashHandState(returnState);
    const armutOwnedCard = returnState.hands[1][0]!;
    const partnerCard = returnState.hands[2][0]!;

    const badReturns: readonly {
      readonly name: string;
      readonly action: unknown;
      readonly expectedReason: string;
    }[] = [
      {
        name: "short return",
        action: { type: "poverty_return", cards: [partnerCard] },
        expectedReason: "rule_violation",
      },
      {
        name: "overlong return",
        action: {
          type: "poverty_return",
          cards: returnState.hands[2].slice(0, 4),
        },
        expectedReason: "rule_violation",
      },
      {
        name: "duplicate physical card in return",
        action: {
          type: "poverty_return",
          cards: [partnerCard, partnerCard, returnState.hands[2][1]!],
        },
        expectedReason: "rule_violation",
      },
      {
        name: "wrong-owner card in return",
        action: {
          type: "poverty_return",
          cards: [partnerCard, returnState.hands[2][1]!, armutOwnedCard],
        },
        expectedReason: "rule_violation",
      },
      {
        name: "poverty_offer during awaiting_return stage",
        action: {
          type: "poverty_offer",
          cards: returnState.hands[2].slice(0, 3),
        },
        expectedReason: "wrong_phase",
      },
    ];

    for (const tc of badReturns) {
      const res = transitionHand(returnState, 2, tc.action, POVERTY_REGISTRY);
      assert.equal(res.accepted, false, `Expected rejection for: ${tc.name}`);
      if (!res.accepted) {
        assert.equal(res.reason, tc.expectedReason, `Case: ${tc.name}`);
      }
      assert.equal(hashHandState(returnState), hashBefore);
    }
  });

  it("uses the same physical copies for a raw offer and its canonical action", () => {
    const state = createPovertyOfferState({
      deckSize: 48,
      armutSeat: 1,
      armutHand,
    });
    const raw = transitionHand(
      state,
      1,
      { type: "poverty_offer", cards: ["C9#1", "DJ#0", "DK#0"] },
      POVERTY_REGISTRY,
    );
    const canonical = transitionHand(
      state,
      1,
      { type: "poverty_offer", cards: ["C9", "DJ", "DK"] },
      POVERTY_REGISTRY,
    );

    assert.equal(raw.accepted, true);
    assert.equal(canonical.accepted, true);
    assert.equal(hashHandState(raw.state), hashHandState(canonical.state));
  });

  it("resolves mixed CardTypeId and PhysicalCardId deterministically without collision", () => {
    const state = createPovertyOfferState({
      deckSize: 48,
      armutSeat: 1,
      armutHand,
      armutOverrides: { mustOfferAllTrumps: false },
    });

    // Hand has C9#0 and C9#1. Requesting ["C9", "C9#0", "DJ"] must resolve
    // C9#0 explicitly and then C9 -> C9#1 (lowest remaining available copy).
    const res = transitionHand(
      state,
      1,
      { type: "poverty_offer", cards: ["C9", "C9#0", "DJ"] },
      POVERTY_REGISTRY,
    );
    assert.equal(res.accepted, true);
    if (!res.accepted) return;
    assert.deepEqual(res.state.poverty.offeredCards, ["C9#0", "C9#1", "DJ#0"]);
  });
});
