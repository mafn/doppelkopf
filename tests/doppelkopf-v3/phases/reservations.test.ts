import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { GameActionV3 } from "../../../src/lib/doppelkopf/v3/engine/contracts/actions";
import type { Seat } from "../../../src/lib/doppelkopf/v3/engine/contracts/core";
import {
  createInitialHandState,
  hashHandState,
  legalActionsForHand,
  transitionHand,
  type AuthoritativeHandStateV3,
  type PhaseHandlerRegistryV3,
} from "../../../src/lib/doppelkopf/v3/engine/kernel";
import {
  reservationsPhaseHandler,
  isSeatEligibleForArmut,
  isSeatEligibleForHochzeit,
  isSeatEligibleForThrow,
} from "../../../src/lib/doppelkopf/v3/phases/reservations";
import {
  SEATS,
  createDeck,
  createPrng,
  openingSeatForDealer,
  seatOrderFrom,
  type DealResult,
  type DeckSize,
  type PhysicalCardId,
} from "../../../src/lib/doppelkopf/v3/prng";
import {
  RULESET_SPEC_SCHEMA,
  SOLO_FAMILIES,
  compileRulesetOrThrow,
  type CompiledRulesetV3,
  type RulesetSpecV3,
  type SoloFamilyV3,
} from "../../../src/lib/doppelkopf/v3/rules";

const REGISTRY: PhaseHandlerRegistryV3 = Object.freeze({
  reservations: reservationsPhaseHandler,
});

function makeRuleset(overrides?: Partial<RulesetSpecV3>): CompiledRulesetV3 {
  const deckSize: DeckSize = overrides?.deckSize ?? 48;
  const spec: RulesetSpecV3 = {
    schema: RULESET_SPEC_SCHEMA,
    id: `test-reservations-${deckSize}-v1`,
    deckSize,
    solos: {
      enabledFamilies: [...SOLO_FAMILIES],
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
      fiveNinesThrow: deckSize === 48,
      fiveKingsThrow: false,
      noTrumpThrow: false,
    },
    session: {
      bockEnabled: false,
      pflichtsoloEnabled: false,
      dealerRotation: "clockwise",
    },
    ...overrides,
  };
  return compileRulesetOrThrow(spec);
}

/**
 * Builds a valid full-deck DealResult where `pinned` maps specific seats to
 * exact cards they must hold, and all remaining cards from the deck fill the
 * remaining slots deterministically.
 */
function buildDeal(
  deckSize: DeckSize,
  dealer: Seat,
  pinned: Partial<Record<Seat, readonly PhysicalCardId[]>>,
): DealResult {
  const handSize = deckSize === 48 ? 12 : 10;
  const fullDeck = createDeck(deckSize);
  const used = new Set<PhysicalCardId>();
  const hands: Record<Seat, PhysicalCardId[]> = {
    0: [],
    1: [],
    2: [],
    3: [],
  };

  for (const seat of SEATS) {
    const cards = pinned[seat] ?? [];
    for (const card of cards) {
      if (used.has(card)) {
        throw new Error(`Duplicate pinned card ${card}`);
      }
      used.add(card);
      hands[seat].push(card);
    }
    if (hands[seat].length > handSize) {
      throw new Error(`Seat ${seat} has too many pinned cards`);
    }
  }

  const remaining = fullDeck.filter((c) => !used.has(c));
  let idx = 0;
  for (const seat of SEATS) {
    while (hands[seat].length < handSize) {
      hands[seat].push(remaining[idx]!);
      idx += 1;
    }
  }

  const prng = createPrng(1, "deal");
  return {
    deckSize,
    dealer,
    openingSeat: openingSeatForDealer(dealer),
    hands,
    finalPrng: prng.snapshot(),
  };
}

function runReservationSequence(
  initialState: AuthoritativeHandStateV3,
  actionsBySeat: Readonly<Record<Seat, GameActionV3>>,
): AuthoritativeHandStateV3 {
  let state = initialState;
  for (const seat of initialState.reservations.order) {
    assert.equal(state.activeSeat, seat);
    const result = transitionHand(state, seat, actionsBySeat[seat], REGISTRY);
    assert.equal(
      result.accepted,
      true,
      `Expected seat ${seat} action ${actionsBySeat[seat].type} to be accepted`,
    );
    state = result.state;
  }
  return state;
}

describe("ENG3-007: Reservations, Solos, and Contract Formation", () => {
  describe("all-pass normal 2v2 and silent-solo flows", () => {
    it("resolves all-pass 2v2 normal hand with Club Queen holders on Re", () => {
      const rules = makeRuleset();
      const deal = buildDeal(48, 3, {
        0: ["CQ#0"],
        2: ["CQ#1"],
      });
      const { state: initial } = createInitialHandState({
        rules,
        seed: 101,
        dealer: 3,
        dealOverride: deal,
      });

      assert.equal(initial.phase, "reservations");
      assert.equal(initial.activeSeat, 0);
      assert.deepEqual(initial.reservations.order, [0, 1, 2, 3]);

      let state = initial;
      for (let i = 0; i < 4; i += 1) {
        const seat: Seat = initial.reservations.order[i]!;
        const res = transitionHand(
          state,
          seat,
          { type: "reservation_pass" },
          REGISTRY,
        );
        assert.equal(res.accepted, true);
        if (i < 3) {
          assert.deepEqual(res.publicEvents, [
            { type: "reservation", seat, action: "reservation_pass" },
          ]);
          assert.equal(res.state.phase, "reservations");
          assert.equal(res.state.activeSeat, initial.reservations.order[i + 1]);
        } else {
          assert.deepEqual(res.publicEvents, [
            { type: "reservation", seat, action: "reservation_pass" },
            { type: "phase_changed", phase: "play" },
          ]);
        }
        state = res.state;
      }

      assert.equal(state.step, 4);
      assert.equal(state.phase, "play");
      assert.equal(state.activeSeat, initial.openingSeat);
      assert.deepEqual(state.contract, { type: "normal" });
      assert.deepEqual(state.parties, {
        type: "resolved",
        re: [0, 2],
        kontra: [1, 3],
      });
      assert.equal(state.reservations.resolvedWinnerSeat, null);
      assert.equal(state.reservations.resolvedKind, "normal");
      assert.equal(state.hochzeit.silentSolo, false);
      assert.equal(state.hochzeit.hochzeitSeat, null);
    });

    it("resolves all-pass with both Club Queens on one seat as silent solo when enabled", () => {
      const rules = makeRuleset();
      const deal = buildDeal(48, 0, {
        2: ["CQ#0", "CQ#1"],
      });
      const { state: initial } = createInitialHandState({
        rules,
        seed: 102,
        dealer: 0,
        dealOverride: deal,
      });

      const finalState = runReservationSequence(initial, {
        0: { type: "reservation_pass" },
        1: { type: "reservation_pass" },
        2: { type: "reservation_pass" },
        3: { type: "reservation_pass" },
      });

      assert.equal(finalState.phase, "play");
      assert.equal(finalState.activeSeat, initial.openingSeat);
      assert.deepEqual(finalState.contract, { type: "normal" });
      assert.deepEqual(finalState.parties, {
        type: "resolved",
        re: [2],
        kontra: [0, 1, 3],
        soloSeat: 2,
      });
      assert.deepEqual(finalState.hochzeit, {
        hochzeitSeat: 2,
        clarified: true,
        clarificationTrickIndex: null,
        partnerSeat: null,
        silentSolo: true,
      });
      assert.equal(finalState.reservations.resolvedWinnerSeat, null);
      assert.equal(finalState.reservations.resolvedKind, "normal");
    });

    it("does not mark silentSolo when silentSoloEnabled is false", () => {
      const base = makeRuleset();
      const rules = makeRuleset({
        hochzeit: {
          ...base.spec.hochzeit,
          enabled: false,
          silentSoloEnabled: false,
        },
      });
      const deal = buildDeal(48, 0, {
        1: ["CQ#0", "CQ#1"],
      });
      const { state: initial } = createInitialHandState({
        rules,
        seed: 103,
        dealer: 0,
        dealOverride: deal,
      });

      const finalState = runReservationSequence(initial, {
        0: { type: "reservation_pass" },
        1: { type: "reservation_pass" },
        2: { type: "reservation_pass" },
        3: { type: "reservation_pass" },
      });

      assert.equal(finalState.phase, "play");
      assert.deepEqual(finalState.contract, { type: "normal" });
      assert.deepEqual(finalState.parties, {
        type: "resolved",
        re: [1],
        kontra: [0, 2, 3],
        soloSeat: 1,
      });
      assert.equal(finalState.hochzeit.silentSolo, false);
    });
  });

  describe("solo families and soloLeader configuration", () => {
    for (const family of SOLO_FAMILIES) {
      it(`forms ${family} solo with soloLeader="forehand"`, () => {
        const rules = makeRuleset();
        const { state: initial } = createInitialHandState({
          rules,
          seed: 200,
          dealer: 0, // openingSeat = 1
        });

        const finalState = runReservationSequence(initial, {
          0: { type: "reservation_pass" },
          1: { type: "reservation_pass" },
          2: { type: "reservation_pass" },
          3: { type: "solo", family },
        });

        assert.equal(finalState.phase, "play");
        assert.equal(finalState.activeSeat, 1); // forehand (openingSeat)
        assert.deepEqual(finalState.contract, { type: "solo", family });
        assert.deepEqual(finalState.parties, {
          type: "resolved",
          re: [3],
          kontra: [0, 1, 2],
          soloSeat: 3,
        });
        assert.equal(finalState.reservations.resolvedWinnerSeat, 3);
        assert.equal(finalState.reservations.resolvedKind, "lustsolo");
        assert.deepEqual(finalState.publicEventLog[3], {
          type: "reservation",
          seat: 3,
          action: "solo",
          family,
        });
        assert.equal("family" in finalState.publicEventLog[0]!, false);
      });

      it(`forms ${family} solo with soloLeader="soloist"`, () => {
        const base = makeRuleset();
        const rules = makeRuleset({
          solos: {
            ...base.spec.solos,
            soloLeader: "soloist",
          },
        });
        const { state: initial } = createInitialHandState({
          rules,
          seed: 201,
          dealer: 0, // openingSeat = 1
        });

        const finalState = runReservationSequence(initial, {
          0: { type: "reservation_pass" },
          1: { type: "reservation_pass" },
          2: { type: "reservation_pass" },
          3: { type: "solo", family },
        });

        assert.equal(finalState.phase, "play");
        assert.equal(finalState.activeSeat, 3); // soloist leads
        assert.deepEqual(finalState.contract, { type: "solo", family });
        assert.deepEqual(finalState.parties, {
          type: "resolved",
          re: [3],
          kontra: [0, 1, 2],
          soloSeat: 3,
        });
      });
    }
  });

  describe("announced Hochzeit", () => {
    it("forms contingent party state and transitions to play led by openingSeat", () => {
      const rules = makeRuleset();
      const deal = buildDeal(48, 1, {
        // openingSeat = 2
        0: ["CQ#0", "CQ#1"],
      });
      const { state: initial } = createInitialHandState({
        rules,
        seed: 300,
        dealer: 1,
        dealOverride: deal,
      });

      assert.equal(isSeatEligibleForHochzeit(initial.hands[0], rules), true);
      assert.equal(isSeatEligibleForHochzeit(initial.hands[2], rules), false);

      const finalState = runReservationSequence(initial, {
        2: { type: "reservation_pass" },
        3: { type: "reservation_pass" },
        0: { type: "hochzeit" },
        1: { type: "reservation_pass" },
      });

      assert.equal(finalState.phase, "play");
      assert.equal(finalState.activeSeat, 2); // openingSeat
      assert.deepEqual(finalState.contract, { type: "hochzeit" });
      assert.deepEqual(finalState.parties, {
        type: "contingent",
        hochzeitSeat: 0,
      });
      assert.deepEqual(finalState.hochzeit, {
        hochzeitSeat: 0,
        clarified: false,
        clarificationTrickIndex: null,
        partnerSeat: null,
        silentSolo: false,
      });
      assert.equal(finalState.reservations.resolvedWinnerSeat, 0);
      assert.equal(finalState.reservations.resolvedKind, "hochzeit");
    });
  });

  describe("Armut handoff to poverty_exchange", () => {
    it("transitions to poverty_exchange (awaiting_offer) with clockwise candidateOrder", () => {
      const rules = makeRuleset();
      // Give seat 2 exactly 3 trumps (DA#0, DK#0, DJ#0) and 9 non-trumps
      const armutHand: PhysicalCardId[] = [
        "DA#0",
        "DK#0",
        "DJ#0",
        "CA#0",
        "CA#1",
        "CT#0",
        "CT#1",
        "CK#0",
        "CK#1",
        "C9#0",
        "SA#0",
        "ST#0",
      ];
      const deal = buildDeal(48, 3, { 2: armutHand });
      const { state: initial } = createInitialHandState({
        rules,
        seed: 400,
        dealer: 3,
        dealOverride: deal,
      });

      assert.equal(isSeatEligibleForArmut(initial.hands[2], rules), true);

      const finalState = runReservationSequence(initial, {
        0: { type: "reservation_pass" },
        1: { type: "reservation_pass" },
        2: { type: "armut" },
        3: { type: "reservation_pass" },
      });

      assert.equal(finalState.phase, "poverty_exchange");
      assert.equal(finalState.activeSeat, 2);
      assert.deepEqual(finalState.contract, { type: "armut" });
      assert.deepEqual(finalState.parties, {
        type: "resolved",
        re: [2],
        kontra: [0, 1, 3],
      });
      assert.equal(
        "soloSeat" in finalState.parties && finalState.parties.soloSeat,
        false,
      );
      assert.deepEqual(finalState.poverty, {
        armutSeat: 2,
        partnerSeat: null,
        candidateOrder: seatOrderFrom(2).slice(1), // [3, 0, 1]
        rejectedSeats: [],
        offeredCards: [],
        returnedCards: [],
        trumpCountOffered: 0,
        exchangeStage: "awaiting_offer",
      });
      assert.deepEqual(finalState.poverty.candidateOrder, [3, 0, 1]);
      assert.equal(finalState.reservations.resolvedWinnerSeat, 2);
      assert.equal(finalState.reservations.resolvedKind, "armut");
    });

    it("rejects Armut when seat holds more trumps than maxTrumpsToDeclare", () => {
      const rules = makeRuleset();
      // 4 trumps (maxTrumpsToDeclare is 3)
      const fourTrumpHand: PhysicalCardId[] = [
        "DA#0",
        "DK#0",
        "DJ#0",
        "HT#0",
        "CA#0",
        "CA#1",
        "CT#0",
        "CT#1",
        "CK#0",
        "CK#1",
        "C9#0",
        "SA#0",
      ];
      const deal = buildDeal(48, 3, { 0: fourTrumpHand });
      const { state: initial } = createInitialHandState({
        rules,
        seed: 401,
        dealer: 3,
        dealOverride: deal,
      });

      assert.equal(isSeatEligibleForArmut(initial.hands[0], rules), false);
      const legal = legalActionsForHand(initial, REGISTRY);
      assert.equal(
        legal.some((a) => a.action.type === "armut"),
        false,
      );

      const hashBefore = hashHandState(initial);
      const rejected = transitionHand(initial, 0, { type: "armut" }, REGISTRY);
      assert.equal(rejected.accepted, false);
      if (!rejected.accepted) {
        assert.equal(rejected.reason, "rule_violation");
      }
      assert.equal(hashHandState(rejected.state), hashBefore);
    });
  });

  describe("throw triggers and redeal outcome", () => {
    it("allows throw on fiveNinesThrow and completes hand with redeal outcome", () => {
      const rules = makeRuleset({
        redeals: {
          fiveNinesThrow: true,
          fiveKingsThrow: false,
          noTrumpThrow: false,
        },
      });
      const fiveNinesHand: PhysicalCardId[] = [
        "C9#0",
        "C9#1",
        "S9#0",
        "S9#1",
        "H9#0",
        "CA#0",
        "CT#0",
        "SA#0",
        "ST#0",
        "DA#0",
        "DT#0",
        "DJ#0",
      ];
      const deal = buildDeal(48, 3, { 0: fiveNinesHand });
      const { state: initial } = createInitialHandState({
        rules,
        seed: 500,
        dealer: 3,
        dealOverride: deal,
      });

      assert.equal(isSeatEligibleForThrow(initial.hands[0], rules), true);

      const finalState = runReservationSequence(initial, {
        0: { type: "throw" },
        1: { type: "reservation_pass" },
        2: { type: "reservation_pass" },
        3: { type: "reservation_pass" },
      });

      assert.equal(finalState.phase, "completed");
      assert.equal(finalState.activeSeat, null);
      assert.deepEqual(finalState.outcome, {
        type: "redeal",
        reason: "throw",
        initiatorSeat: 0,
      });
      assert.equal(finalState.reservations.resolvedWinnerSeat, 0);
      assert.equal(finalState.reservations.resolvedKind, "throw");
      assert.deepEqual(finalState.publicEventLog.at(-1), {
        type: "phase_changed",
        phase: "completed",
      });
    });

    it("allows throw on fiveKingsThrow and rejects with only 4 kings", () => {
      const rules = makeRuleset({
        redeals: {
          fiveNinesThrow: false,
          fiveKingsThrow: true,
          noTrumpThrow: false,
        },
      });
      const fiveKingsHand: PhysicalCardId[] = [
        "CK#0",
        "CK#1",
        "SK#0",
        "SK#1",
        "HK#0",
        "CA#0",
        "CT#0",
        "SA#0",
        "ST#0",
        "DA#0",
        "DT#0",
        "DJ#0",
      ];
      const fourKingsHand: PhysicalCardId[] = [
        "HK#1",
        "DK#0",
        "DK#1",
        "CA#1",
        "CT#1",
        "SA#1",
        "ST#1",
        "HA#0",
        "HA#1",
        "DQ#0",
        "SQ#0",
        "HQ#0",
      ];
      const deal = buildDeal(48, 3, {
        0: fiveKingsHand,
        1: fourKingsHand,
      });
      const { state: initial } = createInitialHandState({
        rules,
        seed: 501,
        dealer: 3,
        dealOverride: deal,
      });

      assert.equal(isSeatEligibleForThrow(initial.hands[0], rules), true);
      assert.equal(isSeatEligibleForThrow(initial.hands[1], rules), false);

      const finalState = runReservationSequence(initial, {
        0: { type: "throw" },
        1: { type: "reservation_pass" },
        2: { type: "reservation_pass" },
        3: { type: "reservation_pass" },
      });

      assert.equal(finalState.phase, "completed");
      assert.deepEqual(finalState.outcome, {
        type: "redeal",
        reason: "throw",
        initiatorSeat: 0,
      });
    });

    it("allows throw on noTrumpThrow (including 40-card deck)", () => {
      const rules = makeRuleset({
        deckSize: 40,
        redeals: {
          fiveNinesThrow: false,
          fiveKingsThrow: false,
          noTrumpThrow: true,
        },
      });
      // 10 non-trump cards in 40-card deck (no diamonds, no queens, no jacks, no HT)
      const zeroTrumpHand: PhysicalCardId[] = [
        "CA#0",
        "CA#1",
        "CT#0",
        "CT#1",
        "CK#0",
        "CK#1",
        "SA#0",
        "SA#1",
        "ST#0",
        "HA#0",
      ];
      const deal = buildDeal(40, 2, { 3: zeroTrumpHand });
      const { state: initial } = createInitialHandState({
        rules,
        seed: 502,
        dealer: 2,
        dealOverride: deal,
      });

      assert.equal(isSeatEligibleForThrow(initial.hands[3], rules), true);
      assert.equal(isSeatEligibleForThrow(initial.hands[0], rules), false);

      const finalState = runReservationSequence(initial, {
        3: { type: "throw" },
        0: { type: "reservation_pass" },
        1: { type: "reservation_pass" },
        2: { type: "reservation_pass" },
      });

      assert.equal(finalState.phase, "completed");
      assert.deepEqual(finalState.outcome, {
        type: "redeal",
        reason: "throw",
        initiatorSeat: 3,
      });
    });
  });

  describe("compiled precedence and tie-breaking by reservations.order", () => {
    it("resolves higher-precedence reservation even when declared by a later seat", () => {
      // Precedence: throw < pflichtsolo < lustsolo < armut < hochzeit
      const rules = makeRuleset();
      const armutHand: PhysicalCardId[] = [
        "DA#0",
        "DK#0",
        "DJ#0",
        "CA#0",
        "CA#1",
        "CT#0",
        "CT#1",
        "CK#0",
        "CK#1",
        "C9#0",
        "SA#0",
        "ST#0",
      ];
      const deal = buildDeal(48, 3, {
        0: ["CQ#0", "CQ#1"], // hochzeit (rank 4)
        1: armutHand, // armut (rank 3)
        // seat 2 declares solo (lustsolo, rank 2)
      });
      const { state: initial } = createInitialHandState({
        rules,
        seed: 600,
        dealer: 3,
        dealOverride: deal,
      });

      const finalState = runReservationSequence(initial, {
        0: { type: "hochzeit" },
        1: { type: "armut" },
        2: { type: "solo", family: "queens" },
        3: { type: "reservation_pass" },
      });

      assert.equal(finalState.phase, "play");
      assert.deepEqual(finalState.contract, { type: "solo", family: "queens" });
      assert.equal(finalState.reservations.resolvedWinnerSeat, 2);
      assert.equal(finalState.reservations.resolvedKind, "lustsolo");
    });

    it("respects custom compiled precedence where hochzeit outranks lustsolo", () => {
      const base = makeRuleset();
      const rules = makeRuleset({
        solos: {
          ...base.spec.solos,
          reservationPrecedence: [
            "hochzeit",
            "armut",
            "pflichtsolo",
            "lustsolo",
            "throw",
          ],
        },
      });
      const deal = buildDeal(48, 3, {
        3: ["CQ#0", "CQ#1"],
      });
      const { state: initial } = createInitialHandState({
        rules,
        seed: 601,
        dealer: 3,
        dealOverride: deal,
      });

      const finalState = runReservationSequence(initial, {
        0: { type: "solo", family: "clubs" },
        1: { type: "reservation_pass" },
        2: { type: "reservation_pass" },
        3: { type: "hochzeit" },
      });

      assert.equal(finalState.phase, "play");
      assert.deepEqual(finalState.contract, { type: "hochzeit" });
      assert.equal(finalState.reservations.resolvedWinnerSeat, 3);
      assert.equal(finalState.reservations.resolvedKind, "hochzeit");
    });

    it("breaks ties by earliest seat in reservations.order across all dealer rotations", () => {
      const rules = makeRuleset();
      const families: readonly SoloFamilyV3[] = [
        "clubs",
        "spades",
        "hearts",
        "diamonds",
      ];

      for (const dealer of SEATS) {
        const { state: initial } = createInitialHandState({
          rules,
          seed: 610 + dealer,
          dealer,
        });
        const order = initial.reservations.order;
        // Second and fourth seats in reservation order both declare solo
        const firstSoloist = order[1]!;
        const secondSoloist = order[3]!;
        const actions: Record<Seat, GameActionV3> = {
          0: { type: "reservation_pass" },
          1: { type: "reservation_pass" },
          2: { type: "reservation_pass" },
          3: { type: "reservation_pass" },
        };
        actions[firstSoloist] = {
          type: "solo",
          family: families[firstSoloist]!,
        };
        actions[secondSoloist] = {
          type: "solo",
          family: families[secondSoloist]!,
        };

        const finalState = runReservationSequence(initial, actions);
        assert.equal(finalState.reservations.resolvedWinnerSeat, firstSoloist);
        assert.deepEqual(finalState.contract, {
          type: "solo",
          family: families[firstSoloist]!,
        });
      }
    });
  });

  describe("legalActions filtering and atomic rejection of disabled/ineligible actions", () => {
    it("omits disabled solo families, hochzeit, armut, and throw from legalActions and rejects them", () => {
      const base = makeRuleset();
      const rules = makeRuleset({
        solos: {
          ...base.spec.solos,
          enabledFamilies: ["queens", "fleischlos"],
        },
        hochzeit: {
          ...base.spec.hochzeit,
          enabled: false,
        },
        armut: {
          ...base.spec.armut,
          enabled: false,
        },
        redeals: {
          fiveNinesThrow: false,
          fiveKingsThrow: false,
          noTrumpThrow: false,
        },
      });
      // Give seat 0 cards that would qualify for hochzeit, armut, and throw if enabled
      const qualifyingHand: PhysicalCardId[] = [
        "CQ#0",
        "CQ#1",
        "C9#0",
        "C9#1",
        "S9#0",
        "S9#1",
        "H9#0",
        "CA#0",
        "CT#0",
        "SA#0",
        "ST#0",
        "HA#0",
      ];
      const deal = buildDeal(48, 3, { 0: qualifyingHand });
      const { state: initial } = createInitialHandState({
        rules,
        seed: 700,
        dealer: 3,
        dealOverride: deal,
      });

      const legal = legalActionsForHand(initial, REGISTRY);
      assert.deepEqual(
        legal.map((a) => a.actionId),
        [
          "reservation:pass",
          "reservation:solo:fleischlos",
          "reservation:solo:queens",
        ],
      );

      const hashBefore = hashHandState(initial);
      const illegalActions: readonly GameActionV3[] = [
        { type: "throw" },
        { type: "hochzeit" },
        { type: "armut" },
        { type: "solo", family: "clubs" },
        { type: "solo", family: "jacks" },
      ];

      for (const illegal of illegalActions) {
        const res = transitionHand(initial, 0, illegal, REGISTRY);
        assert.equal(res.accepted, false);
        if (!res.accepted) {
          assert.equal(res.reason, "rule_violation");
        }
        assert.equal(hashHandState(res.state), hashBefore);
      }
    });

    it("includes all eligible actionIds in canonical order when seat qualifies for everything", () => {
      const rules = makeRuleset({
        redeals: {
          fiveNinesThrow: true,
          fiveKingsThrow: false,
          noTrumpThrow: false,
        },
      });
      // 2 trumps (CQ#0, CQ#1) <= 3 -> Armut + Hochzeit; 5 nines -> Throw
      const allEligibleHand: PhysicalCardId[] = [
        "CQ#0",
        "CQ#1",
        "C9#0",
        "C9#1",
        "S9#0",
        "S9#1",
        "H9#0",
        "CA#0",
        "CT#0",
        "SA#0",
        "ST#0",
        "HA#0",
      ];
      const deal = buildDeal(48, 3, { 0: allEligibleHand });
      const { state: initial } = createInitialHandState({
        rules,
        seed: 701,
        dealer: 3,
        dealOverride: deal,
      });

      const legal = legalActionsForHand(initial, REGISTRY);
      assert.deepEqual(
        legal.map((a) => a.actionId),
        [
          "reservation:pass",
          "reservation:throw",
          "reservation:hochzeit",
          "reservation:armut",
          ...rules.derived.enabledSoloFamilySet.map(
            (f) => `reservation:solo:${f}`,
          ),
        ],
      );
    });
  });

  describe("wrong-seat, wrong-phase, and duplicate decision rejections", () => {
    it("rejects wrong-seat actions atomically via transitionHand", () => {
      const rules = makeRuleset();
      const { state: initial } = createInitialHandState({
        rules,
        seed: 800,
        dealer: 3, // activeSeat = 0
      });
      const hashBefore = hashHandState(initial);

      const res = transitionHand(
        initial,
        1,
        { type: "reservation_pass" },
        REGISTRY,
      );
      assert.equal(res.accepted, false);
      if (!res.accepted) {
        assert.equal(res.reason, "wrong_seat");
      }
      assert.equal(hashHandState(res.state), hashBefore);
    });

    it("rejects duplicate reservation decision for the same seat", () => {
      const rules = makeRuleset();
      const { state: initial } = createInitialHandState({
        rules,
        seed: 801,
        dealer: 3, // order = [0, 1, 2, 3]
      });

      const first = transitionHand(
        initial,
        0,
        { type: "reservation_pass" },
        REGISTRY,
      );
      assert.equal(first.accepted, true);
      if (!first.accepted) {
        return;
      }

      // Via kernel: seat 0 is no longer activeSeat -> wrong_seat
      const viaKernel = transitionHand(
        first.state,
        0,
        { type: "reservation_pass" },
        REGISTRY,
      );
      assert.equal(viaKernel.accepted, false);
      if (!viaKernel.accepted) {
        assert.equal(viaKernel.reason, "wrong_seat");
      }

      // Directly on phase handler: seat 0 is no longer activeSeat -> wrong_seat
      const directWrongSeat = reservationsPhaseHandler.apply(first.state, 0, {
        type: "reservation_pass",
      });
      assert.equal(directWrongSeat.accepted, false);
      if (!directWrongSeat.accepted) {
        assert.equal(directWrongSeat.reason, "wrong_seat");
      }

      // Directly on phase handler with activeSeat forced to 0: duplicate decision -> rule_violation
      const directDuplicate = reservationsPhaseHandler.apply(
        { ...first.state, activeSeat: 0 },
        0,
        { type: "reservation_pass" },
      );
      assert.equal(directDuplicate.accepted, false);
      if (!directDuplicate.accepted) {
        assert.equal(directDuplicate.reason, "rule_violation");
      }
    });

    it("returns empty legalActions and rejects apply when phase is not reservations", () => {
      const rules = makeRuleset();
      const { state: initial } = createInitialHandState({
        rules,
        seed: 802,
        dealer: 3,
      });

      const playState = runReservationSequence(initial, {
        0: { type: "reservation_pass" },
        1: { type: "reservation_pass" },
        2: { type: "reservation_pass" },
        3: { type: "reservation_pass" },
      });
      assert.equal(playState.phase, "play");

      assert.deepEqual(reservationsPhaseHandler.legalActions(playState), []);
      const direct = reservationsPhaseHandler.apply(
        playState,
        playState.activeSeat!,
        { type: "reservation_pass" },
      );
      assert.equal(direct.accepted, false);
      if (!direct.accepted) {
        assert.equal(direct.reason, "rule_violation");
      }
    });
  });
});
