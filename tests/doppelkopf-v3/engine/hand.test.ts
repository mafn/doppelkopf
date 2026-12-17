import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { LegalActionV3 } from "../../../src/lib/doppelkopf/v3/engine/contracts/actions";
import type {
  Seat,
  SeatUtility,
} from "../../../src/lib/doppelkopf/v3/engine/contracts/core";
import {
  DEFAULT_PHASE_REGISTRY_V3,
  applyAction,
  applyActionById,
  createHand,
  inspectSettlement,
  isHandCompleted,
  legalActionsFor,
  validateHand,
} from "../../../src/lib/doppelkopf/v3/engine/hand";
import {
  ACTIVE_GAME_PHASES,
  hashHandState,
  type AuthoritativeHandStateV3,
} from "../../../src/lib/doppelkopf/v3/engine/kernel";
import {
  SEATS,
  createDeck,
  createPrng,
  type PhysicalCardId,
} from "../../../src/lib/doppelkopf/v3/prng";
import {
  RULESET_SPEC_SCHEMA,
  compileRulesetOrThrow,
  type CompiledRulesetV3,
  type RulesetSpecV3,
} from "../../../src/lib/doppelkopf/v3/rules";
import { createDealFromExplicitHands } from "../../../src/lib/doppelkopf/v3/testkit";

function make48Ruleset(overrides?: Partial<RulesetSpecV3>): CompiledRulesetV3 {
  const spec: RulesetSpecV3 = {
    schema: RULESET_SPEC_SCHEMA,
    id: "turnier-48-hand-engine-test",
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
      superschweineEnabled: true,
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
        karlchenGefangen: true,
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
      pflichtsoloEnabled: true,
      dealerRotation: "clockwise",
    },
    ...overrides,
  };
  return compileRulesetOrThrow(spec);
}

function buildExplicitDeal(
  dealer: Seat,
  partialHands: Partial<Record<Seat, readonly PhysicalCardId[]>>,
) {
  const deck = createDeck(48);
  const used = new Set<PhysicalCardId>();
  const hands: Record<Seat, PhysicalCardId[]> = {
    0: [],
    1: [],
    2: [],
    3: [],
  };

  for (const seat of SEATS) {
    const preset = partialHands[seat];
    if (preset) {
      for (const card of preset) {
        if (used.has(card)) {
          throw new Error(`Duplicate card in test fixture: ${card}`);
        }
        used.add(card);
        hands[seat].push(card);
      }
    }
  }

  const remaining = deck.filter((c) => !used.has(c));
  let idx = 0;
  for (const seat of SEATS) {
    while (hands[seat].length < 12) {
      hands[seat].push(remaining[idx]!);
      idx += 1;
    }
  }

  return createDealFromExplicitHands({
    hands,
    dealer,
    deckSize: 48,
  });
}

function assertZeroSumUtility(utility: SeatUtility): void {
  let sum = 0;
  for (const seat of SEATS) {
    const value = utility[seat];
    assert.equal(typeof value, "number");
    assert.ok(Number.isFinite(value), `Expected finite utility, got ${value}`);
    sum += value;
  }
  assert.equal(sum, 0, `Expected zero-sum utility, got sum=${sum}`);
}

function assertUniqueStableActionIds(
  state: AuthoritativeHandStateV3,
): readonly LegalActionV3[] {
  const first = legalActionsFor(state);
  const second = legalActionsFor(state);
  assert.deepEqual(
    first.map((a) => a.actionId),
    second.map((a) => a.actionId),
    "legalActionsFor must return identical stable actionIds across repeated calls",
  );
  const seen = new Set<string>();
  for (const entry of first) {
    assert.ok(entry.actionId.length > 0, "actionId must be non-empty");
    assert.ok(
      !seen.has(entry.actionId),
      `Duplicate actionId: ${entry.actionId}`,
    );
    seen.add(entry.actionId);
  }
  return first;
}

function playToCompletion(
  initialState: AuthoritativeHandStateV3,
  chooseAction: (
    state: AuthoritativeHandStateV3,
    legal: readonly LegalActionV3[],
  ) => LegalActionV3,
  maxSteps = 500,
): { state: AuthoritativeHandStateV3; steps: number } {
  let state = initialState;
  let steps = 0;

  while (!isHandCompleted(state)) {
    assert.ok(
      steps < maxSteps,
      `Hand did not terminate within ${maxSteps} steps (phase=${state.phase})`,
    );
    assert.equal(inspectSettlement(state), null);
    assert.deepEqual(validateHand(state), []);

    const legal = assertUniqueStableActionIds(state);
    assert.ok(
      legal.length >= 1,
      `Nonterminal state (phase=${state.phase}, step=${state.step}) must have >= 1 legal action`,
    );
    assert.notEqual(state.activeSeat, null);

    const chosen = chooseAction(state, legal);
    const res = applyActionById(state, state.activeSeat!, chosen.actionId);
    assert.equal(
      res.accepted,
      true,
      `Legal action ${chosen.actionId} rejected in phase ${state.phase}: ${!res.accepted ? `${res.reason} (${res.detail ?? ""})` : ""}`,
    );

    state = res.state;
    steps += 1;
  }

  assert.equal(isHandCompleted(state), true);
  assert.deepEqual(legalActionsFor(state), []);
  assert.deepEqual(validateHand(state), []);

  return { state, steps };
}

function chooseFirstPlayOrAction(
  _state: AuthoritativeHandStateV3,
  legal: readonly LegalActionV3[],
): LegalActionV3 {
  const playCard = legal.find((a) => a.action.type === "play_card");
  return playCard ?? legal[0]!;
}

describe("ENG3-012: Integrated Hand Engine and Complete Legal Actions", () => {
  it("exports a frozen DEFAULT_PHASE_REGISTRY_V3 covering all 4 active phases", () => {
    assert.equal(Object.isFrozen(DEFAULT_PHASE_REGISTRY_V3), true);
    for (const phase of ACTIVE_GAME_PHASES) {
      const handler = DEFAULT_PHASE_REGISTRY_V3[phase];
      assert.ok(handler !== undefined, `Missing handler for phase "${phase}"`);
      assert.equal(handler.phase, phase);
    }
  });

  it("plays a normal 2v2 seeded hand to settlement with zero-sum utility", () => {
    const rules = make48Ruleset();
    const initial = createHand({ rules, seed: 101, dealer: 0 });
    assert.equal(isHandCompleted(initial.state), false);
    assert.equal(inspectSettlement(initial.state), null);
    assert.deepEqual(validateHand(initial.state), []);

    const { state } = playToCompletion(initial.state, (s, legal) => {
      if (s.phase === "reservations") {
        const pass = legal.find((a) => a.action.type === "reservation_pass");
        assert.ok(pass !== undefined);
        return pass;
      }
      return chooseFirstPlayOrAction(s, legal);
    });

    assert.equal(state.contract?.type, "normal");
    assert.equal(state.outcome?.type, "settled");
    const settlement = inspectSettlement(state);
    assert.ok(settlement !== null);
    assert.deepEqual(settlement.utility, state.outcome.utility);
    assertZeroSumUtility(settlement.utility);
    assert.equal(settlement.reEyes + settlement.kontraEyes, 240);
  });

  it("plays solo hands (Queens, Clubs, Fleischlos) to settlement", () => {
    const rules = make48Ruleset();
    const families = ["queens", "clubs", "fleischlos"] as const;

    for (const [idx, family] of families.entries()) {
      const initial = createHand({ rules, seed: 200 + idx, dealer: 3 });
      // dealer=3 => openingSeat=0
      const { state } = playToCompletion(initial.state, (s, legal) => {
        if (s.phase === "reservations") {
          if (s.activeSeat === 0) {
            const soloAction = legal.find(
              (a) => a.action.type === "solo" && a.action.family === family,
            );
            assert.ok(
              soloAction !== undefined,
              `Expected solo:${family} to be legal`,
            );
            return soloAction;
          }
          return legal.find((a) => a.action.type === "reservation_pass")!;
        }
        return chooseFirstPlayOrAction(s, legal);
      });

      assert.deepEqual(state.contract, { type: "solo", family });
      assert.equal(state.outcome?.type, "settled");
      const settlement = inspectSettlement(state);
      assert.ok(settlement !== null);
      assertZeroSumUtility(settlement.utility);
      assert.equal(state.parties.type, "resolved");
      assert.deepEqual(state.parties.re, [0]);
      assert.deepEqual(state.parties.kontra, [1, 2, 3]);
    }
  });

  it("plays announced Hochzeit through clarification to settlement", () => {
    const rules = make48Ruleset();
    // Seat 0 holds both Club Queens and low cards; seat 1 holds Heart Tens so seat 1 wins trick 1.
    const deal = buildExplicitDeal(3, {
      0: ["CQ#0", "CQ#1", "C9#0", "C9#1", "S9#0", "S9#1"],
      1: ["HT#0", "HT#1", "CA#0", "CA#1"],
    });
    const initial = createHand({
      rules,
      seed: 301,
      dealer: 3,
      dealOverride: deal,
    });

    const { state } = playToCompletion(initial.state, (s, legal) => {
      if (s.phase === "reservations") {
        if (s.activeSeat === 0) {
          const hochzeit = legal.find((a) => a.action.type === "hochzeit");
          assert.ok(
            hochzeit !== undefined,
            "Seat 0 should be able to declare hochzeit",
          );
          return hochzeit;
        }
        return legal.find((a) => a.action.type === "reservation_pass")!;
      }
      // On trick 0: seat 0 plays a non-trump (C9), seat 1 plays CA (or H10) to win the foreign trick.
      if (s.phase === "play" && s.tricks.length === 0) {
        if (s.activeSeat === 0) {
          const c9 = legal.find(
            (a) => a.action.type === "play_card" && a.action.card === "C9",
          );
          if (c9) return c9;
        }
        if (s.activeSeat === 1) {
          const ca = legal.find(
            (a) => a.action.type === "play_card" && a.action.card === "CA",
          );
          if (ca) return ca;
        }
      }
      return chooseFirstPlayOrAction(s, legal);
    });

    assert.equal(state.contract?.type, "hochzeit");
    assert.equal(state.hochzeit.clarified, true);
    assert.equal(state.hochzeit.silentSolo, false);
    assert.notEqual(state.hochzeit.partnerSeat, null);
    assert.equal(state.outcome?.type, "settled");
    const settlement = inspectSettlement(state);
    assert.ok(settlement !== null);
    assertZeroSumUtility(settlement.utility);
  });

  it("resolves unresolved Hochzeit as silent solo when configured", () => {
    const rules = make48Ruleset({
      hochzeit: {
        enabled: true,
        findingRule: "first_foreign_trick",
        clarificationMaxTrick: 3,
        unresolvedFallback: "silent_solo",
        silentSoloEnabled: true,
      },
    });

    // Give seat 0 the top 6 trumps so seat 0 wins tricks 0, 1, 2 unconditionally.
    // Split DA#0 and DA#1 across seats 1 and 2 so no opponent auto-activates Schweine.
    const deal = buildExplicitDeal(3, {
      0: [
        "HT#0",
        "HT#1",
        "CQ#0",
        "CQ#1",
        "SQ#0",
        "SQ#1",
        "HQ#0",
        "HQ#1",
        "DQ#0",
        "DQ#1",
        "CJ#0",
        "CJ#1",
      ],
      1: ["DA#0"],
      2: ["DA#1"],
    });
    const initial = createHand({
      rules,
      seed: 302,
      dealer: 3,
      dealOverride: deal,
    });

    const { state } = playToCompletion(initial.state, (s, legal) => {
      if (s.phase === "reservations") {
        if (s.activeSeat === 0) {
          return legal.find((a) => a.action.type === "hochzeit")!;
        }
        return legal.find((a) => a.action.type === "reservation_pass")!;
      }
      if (s.phase === "play" && s.activeSeat === 0 && s.tricks.length < 3) {
        // Play highest available trump (H10, then CQ, then SQ)
        for (const card of ["HT", "CQ", "SQ"]) {
          const play = legal.find(
            (a) => a.action.type === "play_card" && a.action.card === card,
          );
          if (play) return play;
        }
      }
      return chooseFirstPlayOrAction(s, legal);
    });

    assert.equal(state.hochzeit.clarified, true);
    assert.equal(state.hochzeit.silentSolo, true);
    assert.equal(state.hochzeit.partnerSeat, null);
    assert.equal(state.parties.type, "resolved");
    assert.deepEqual(state.parties.re, [0]);
    assert.equal(state.outcome?.type, "settled");
    const settlement = inspectSettlement(state);
    assert.ok(settlement !== null);
    assertZeroSumUtility(settlement.utility);
  });

  it("triggers redeal on unresolved Hochzeit when configured", () => {
    const rules = make48Ruleset({
      hochzeit: {
        enabled: true,
        findingRule: "first_foreign_trick",
        clarificationMaxTrick: 3,
        unresolvedFallback: "redeal",
        silentSoloEnabled: false,
      },
    });

    const deal = buildExplicitDeal(3, {
      0: [
        "HT#0",
        "HT#1",
        "CQ#0",
        "CQ#1",
        "SQ#0",
        "SQ#1",
        "HQ#0",
        "HQ#1",
        "DQ#0",
        "DQ#1",
        "CJ#0",
        "CJ#1",
      ],
      1: ["DA#0"],
      2: ["DA#1"],
    });
    const initial = createHand({
      rules,
      seed: 303,
      dealer: 3,
      dealOverride: deal,
    });

    const { state } = playToCompletion(initial.state, (s, legal) => {
      if (s.phase === "reservations") {
        if (s.activeSeat === 0) {
          return legal.find((a) => a.action.type === "hochzeit")!;
        }
        return legal.find((a) => a.action.type === "reservation_pass")!;
      }
      if (s.phase === "play" && s.activeSeat === 0 && s.tricks.length < 3) {
        for (const card of ["HT", "CQ", "SQ"]) {
          const play = legal.find(
            (a) => a.action.type === "play_card" && a.action.card === card,
          );
          if (play) return play;
        }
      }
      return chooseFirstPlayOrAction(s, legal);
    });

    assert.equal(state.outcome?.type, "redeal");
    assert.equal(state.outcome.reason, "hochzeit_unresolved");
    assert.equal(inspectSettlement(state), null);
  });

  it("plays Armut through offer -> reject -> accept -> return -> play -> settlement", () => {
    const rules = make48Ruleset();
    // Seat 0 has exactly 2 trumps (<= 3): DJ#0, D9#0 and 10 non-trumps.
    const deal = buildExplicitDeal(3, {
      0: [
        "DJ#0",
        "D9#0",
        "CA#0",
        "CA#1",
        "CT#0",
        "CT#1",
        "CK#0",
        "CK#1",
        "SA#0",
        "SA#1",
        "ST#0",
        "ST#1",
      ],
    });
    const initial = createHand({
      rules,
      seed: 401,
      dealer: 3,
      dealOverride: deal,
    });

    const seenPhases = new Set<string>();
    let sawReject = false;
    let sawAccept = false;
    let sawOffer = false;
    let sawReturn = false;

    const { state } = playToCompletion(initial.state, (s, legal) => {
      seenPhases.add(s.phase);
      if (s.phase === "reservations") {
        if (s.activeSeat === 0) {
          const armut = legal.find((a) => a.action.type === "armut");
          assert.ok(armut !== undefined, "Seat 0 should be eligible for armut");
          return armut;
        }
        return legal.find((a) => a.action.type === "reservation_pass")!;
      }
      if (s.phase === "poverty_exchange") {
        const offer = legal.find((a) => a.action.type === "poverty_offer");
        if (offer) {
          sawOffer = true;
          return offer;
        }
        const ret = legal.find((a) => a.action.type === "poverty_return");
        assert.ok(ret !== undefined);
        sawReturn = true;
        return ret;
      }
      if (s.phase === "poverty_acceptance") {
        if (s.activeSeat === 1) {
          sawReject = true;
          return legal.find((a) => a.action.type === "poverty_reject")!;
        }
        sawAccept = true;
        return legal.find((a) => a.action.type === "poverty_accept")!;
      }
      return chooseFirstPlayOrAction(s, legal);
    });

    assert.equal(sawOffer, true);
    assert.equal(sawReject, true);
    assert.equal(sawAccept, true);
    assert.equal(sawReturn, true);
    assert.ok(seenPhases.has("poverty_exchange"));
    assert.ok(seenPhases.has("poverty_acceptance"));
    assert.ok(seenPhases.has("play"));

    assert.equal(state.contract?.type, "armut");
    assert.equal(state.poverty.armutSeat, 0);
    assert.equal(state.poverty.partnerSeat, 2);
    assert.equal(state.outcome?.type, "settled");
    const settlement = inspectSettlement(state);
    assert.ok(settlement !== null);
    assertZeroSumUtility(settlement.utility);
  });

  it("triggers redeal when all seats reject Armut", () => {
    const rules = make48Ruleset();
    const deal = buildExplicitDeal(3, {
      0: [
        "DJ#0",
        "D9#0",
        "CA#0",
        "CA#1",
        "CT#0",
        "CT#1",
        "CK#0",
        "CK#1",
        "SA#0",
        "SA#1",
        "ST#0",
        "ST#1",
      ],
    });
    const initial = createHand({
      rules,
      seed: 402,
      dealer: 3,
      dealOverride: deal,
    });

    const { state } = playToCompletion(initial.state, (s, legal) => {
      if (s.phase === "reservations") {
        if (s.activeSeat === 0) {
          return legal.find((a) => a.action.type === "armut")!;
        }
        return legal.find((a) => a.action.type === "reservation_pass")!;
      }
      if (s.phase === "poverty_exchange") {
        return legal.find((a) => a.action.type === "poverty_offer")!;
      }
      if (s.phase === "poverty_acceptance") {
        return legal.find((a) => a.action.type === "poverty_reject")!;
      }
      return chooseFirstPlayOrAction(s, legal);
    });

    assert.equal(state.outcome?.type, "redeal");
    assert.equal(state.outcome.reason, "armut_no_acceptance");
    assert.equal(inspectSettlement(state), null);
  });

  it("triggers redeal when a seat declares throw (5 nines)", () => {
    const rules = make48Ruleset();
    const deal = buildExplicitDeal(3, {
      0: ["C9#0", "C9#1", "S9#0", "S9#1", "H9#0", "D9#0"],
    });
    const initial = createHand({
      rules,
      seed: 501,
      dealer: 3,
      dealOverride: deal,
    });

    const { state } = playToCompletion(initial.state, (s, legal) => {
      if (s.phase === "reservations" && s.activeSeat === 0) {
        const throwAction = legal.find((a) => a.action.type === "throw");
        assert.ok(
          throwAction !== undefined,
          "Seat 0 with 6 nines should be eligible for throw",
        );
        return throwAction;
      }
      return (
        legal.find((a) => a.action.type === "reservation_pass") ?? legal[0]!
      );
    });

    assert.equal(state.outcome?.type, "redeal");
    assert.equal(state.outcome.reason, "throw");
    assert.equal(state.outcome.initiatorSeat, 0);
    assert.equal(inspectSettlement(state), null);
  });

  it("interleaves announcements and Schweine declarations with card play to settlement", () => {
    const rules = make48Ruleset();
    // Seat 0 holds CQ#0 (Re) and both Diamond Aces (Schweine); seat 1 holds CQ#1 (Re); seats 2 & 3 are Kontra.
    const deal = buildExplicitDeal(3, {
      0: ["CQ#0", "DA#0", "DA#1", "HT#0"],
      1: ["CQ#1"],
    });
    const initial = createHand({
      rules,
      seed: 601,
      dealer: 3,
      dealOverride: deal,
    });

    let declaredSchweine = false;
    let announcedRe = false;
    let announcedKontra = false;

    const { state } = playToCompletion(initial.state, (s, legal) => {
      if (s.phase === "reservations") {
        return legal.find((a) => a.action.type === "reservation_pass")!;
      }
      if (s.phase === "play") {
        if (!declaredSchweine) {
          const schweine = legal.find(
            (a) => a.action.type === "declare_schweine",
          );
          if (schweine) {
            declaredSchweine = true;
            return schweine;
          }
        }
        if (!announcedRe) {
          const re = legal.find(
            (a) =>
              a.action.type === "announce" && a.action.announcement === "re",
          );
          if (re) {
            announcedRe = true;
            return re;
          }
        }
        if (!announcedKontra) {
          const kontra = legal.find(
            (a) =>
              a.action.type === "announce" &&
              a.action.announcement === "kontra",
          );
          if (kontra) {
            announcedKontra = true;
            return kontra;
          }
        }
      }
      return chooseFirstPlayOrAction(s, legal);
    });

    assert.equal(declaredSchweine, true);
    assert.equal(announcedRe, true);
    assert.equal(announcedKontra, true);
    assert.equal(state.promotions.schweineActive, true);
    assert.equal(state.promotions.schweineSeat, 0);
    assert.ok(state.announcements.re.some((r) => r.level === "re"));
    assert.ok(state.announcements.kontra.some((r) => r.level === "kontra"));
    assert.equal(state.outcome?.type, "settled");
    const settlement = inspectSettlement(state);
    assert.ok(settlement !== null);
    assertZeroSumUtility(settlement.utility);
  });

  it("traverses 50 seeded hands with legal-random policy cleanly and zero-sum", () => {
    const rules = make48Ruleset();
    let settledCount = 0;
    let redealCount = 0;

    for (let i = 0; i < 50; i += 1) {
      const seed = 10_000 + i;
      const dealer = (i % 4) as Seat;
      const prng = createPrng(seed, "policy");
      const initial = createHand({ rules, seed, dealer });

      const { state } = playToCompletion(initial.state, (_s, legal) => {
        const index = prng.nextInt(legal.length);
        return legal[index]!;
      });

      assert.ok(state.outcome !== null);
      if (state.outcome.type === "settled") {
        settledCount += 1;
        const settlement = inspectSettlement(state);
        assert.ok(settlement !== null);
        assert.deepEqual(settlement.utility, state.outcome.utility);
        assertZeroSumUtility(settlement.utility);
      } else {
        redealCount += 1;
        assert.equal(inspectSettlement(state), null);
      }
    }

    assert.equal(settledCount + redealCount, 50);
    assert.ok(
      settledCount > 0,
      "Expected at least one settled hand in 50 seeds",
    );
  });

  it("preserves atomicity and state hash on wrong actionId, wrong seat, and wrong phase", () => {
    const rules = make48Ruleset();
    const initial = createHand({ rules, seed: 701, dealer: 0 });
    const state = initial.state;
    const hashBefore = hashHandState(state);
    const activeSeat = state.activeSeat!;
    const wrongSeat = ((activeSeat + 1) % 4) as Seat;

    // 1. Unknown actionId via applyActionById
    const unknownRes = applyActionById(state, activeSeat, "nonexistent:action");
    assert.equal(unknownRes.accepted, false);
    assert.equal(unknownRes.reason, "unknown_action");
    assert.equal(unknownRes.state, state);
    assert.equal(hashHandState(state), hashBefore);

    // 2. Wrong seat via applyActionById
    const legal = legalActionsFor(state);
    const wrongSeatRes = applyActionById(state, wrongSeat, legal[0]!.actionId);
    assert.equal(wrongSeatRes.accepted, false);
    assert.equal(wrongSeatRes.reason, "wrong_seat");
    assert.equal(wrongSeatRes.state, state);
    assert.equal(hashHandState(state), hashBefore);

    // 3. Wrong phase action via applyAction
    const wrongPhaseRes = applyAction(state, activeSeat, {
      type: "play_card",
      card: "CQ",
    });
    assert.equal(wrongPhaseRes.accepted, false);
    assert.equal(wrongPhaseRes.reason, "wrong_phase");
    assert.equal(wrongPhaseRes.state, state);
    assert.equal(hashHandState(state), hashBefore);

    // 4. Completed hand rejects both applyActionById and applyAction with wrong_phase
    const { state: completed } = playToCompletion(state, (s, actions) => {
      if (s.phase === "reservations") {
        return actions.find((a) => a.action.type === "reservation_pass")!;
      }
      return chooseFirstPlayOrAction(s, actions);
    });
    const completedHash = hashHandState(completed);

    const byIdCompleted = applyActionById(completed, 0, "play:CQ");
    assert.equal(byIdCompleted.accepted, false);
    assert.equal(byIdCompleted.reason, "wrong_phase");
    assert.equal(byIdCompleted.state, completed);
    assert.equal(hashHandState(completed), completedHash);

    const rawCompleted = applyAction(completed, 0, {
      type: "reservation_pass",
    });
    assert.equal(rawCompleted.accepted, false);
    assert.equal(rawCompleted.reason, "wrong_phase");
    assert.equal(rawCompleted.state, completed);
    assert.equal(hashHandState(completed), completedHash);
  });
});
