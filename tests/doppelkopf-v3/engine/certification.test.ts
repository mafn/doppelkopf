import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Seat } from "../../../src/lib/doppelkopf/v3/engine/contracts/core";
import type {
  AuthoritativeGameReplayV3,
  ReplayStepV3,
} from "../../../src/lib/doppelkopf/v3/engine/contracts/replay";
import {
  applyAction,
  applyActionById,
  createHand,
  inspectSettlement,
  isHandCompleted,
  legalActionsFor,
  validateHand,
} from "../../../src/lib/doppelkopf/v3/engine/hand";
import {
  hashHandState,
  type AuthoritativeHandStateV3,
} from "../../../src/lib/doppelkopf/v3/engine/kernel";
import {
  OBSERVATION_SCHEMA_V3,
  hashObservation,
  observationFor,
} from "../../../src/lib/doppelkopf/v3/engine/observation";
import {
  REPLAY_SCHEMA_V3,
  ReplayError,
  buildReplayStep,
  executeReplay,
  hashReplay,
  recordHandReplay,
} from "../../../src/lib/doppelkopf/v3/engine/replay";
import {
  SEATS,
  createDeck,
  createPrng,
  relativeSeat,
  type DealResult,
  type PhysicalCardId,
} from "../../../src/lib/doppelkopf/v3/prng";
import type { CompiledRulesetV3 } from "../../../src/lib/doppelkopf/v3/rules";
import {
  TURNIER_48_V1,
  WEBSITE_48_V1,
} from "../../../src/lib/doppelkopf/v3/rules/packs";
import { createDealFromExplicitHands } from "../../../src/lib/doppelkopf/v3/testkit";

function buildExplicitDeal(
  dealer: Seat,
  partialHands: Partial<Record<Seat, readonly PhysicalCardId[]>>,
): DealResult {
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
          throw new Error(`Duplicate card in explicit deal fixture: ${card}`);
        }
        used.add(card);
        hands[seat].push(card);
      }
    }
  }

  const remaining = deck.filter((card) => !used.has(card));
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

function stepAction(
  state: AuthoritativeHandStateV3,
  actionId: string,
  steps?: ReplayStepV3[],
): AuthoritativeHandStateV3 {
  assert.notEqual(
    state.activeSeat,
    null,
    `Expected active seat before applying "${actionId}" in phase "${state.phase}"`,
  );
  const seat = state.activeSeat!;
  const res = applyActionById(state, seat, actionId);
  assert.equal(
    res.accepted,
    true,
    `Expected action "${actionId}" for seat ${seat} to be accepted, got ${
      res.accepted ? "accepted" : `${res.reason}: ${res.detail ?? ""}`
    }`,
  );
  if (steps !== undefined) {
    steps.push(buildReplayStep(state, actionId, res.state));
  }
  return res.state;
}

function playToCompletion(
  initialState: AuthoritativeHandStateV3,
  seed: number,
  options?: {
    readonly preferredFirstActions?: readonly string[];
    readonly maxSteps?: number;
    readonly weightedReservations?: boolean;
  },
): {
  readonly finalState: AuthoritativeHandStateV3;
  readonly steps: readonly ReplayStepV3[];
  readonly actionTrace: readonly string[];
} {
  const prng = createPrng(seed, "policy");
  const steps: ReplayStepV3[] = [];
  const actionTrace: string[] = [];
  let state = initialState;
  const maxSteps = options?.maxSteps ?? 250;

  let preferredIndex = 0;
  const preferred = options?.preferredFirstActions ?? [];

  while (!isHandCompleted(state)) {
    if (steps.length >= maxSteps) {
      throw new Error(
        `Hand did not terminate within ${maxSteps} steps (phase=${state.phase}, trace=${actionTrace.join(" -> ")})`,
      );
    }

    const legal = legalActionsFor(state);
    assert.ok(
      legal.length > 0,
      `Nonterminal state in phase "${state.phase}" has no legal actions (trace=${actionTrace.join(" -> ")})`,
    );

    let chosenId: string;
    if (preferredIndex < preferred.length) {
      const candidate = preferred[preferredIndex]!;
      preferredIndex += 1;
      assert.ok(
        legal.some((entry) => entry.actionId === candidate),
        `Preferred action "${candidate}" not in legal actions [${legal.map((a) => a.actionId).join(", ")}]`,
      );
      chosenId = candidate;
    } else if (
      options?.weightedReservations === true &&
      state.phase === "reservations"
    ) {
      const specialReservation = legal.find(
        (entry) =>
          entry.actionId === "reservation:hochzeit" ||
          entry.actionId === "reservation:armut" ||
          entry.actionId === "reservation:throw",
      );
      const passAction = legal.find(
        (entry) => entry.actionId === "reservation:pass",
      );
      const nonPassActions = legal.filter(
        (entry) => entry.actionId !== "reservation:pass",
      );
      if (specialReservation !== undefined && prng.nextInt(100) < 85) {
        chosenId = specialReservation.actionId;
      } else if (passAction !== undefined && nonPassActions.length > 0) {
        if (prng.nextInt(100) < 85) {
          chosenId = passAction.actionId;
        } else {
          chosenId =
            nonPassActions[prng.nextInt(nonPassActions.length)]!.actionId;
        }
      } else {
        chosenId = legal[prng.nextInt(legal.length)]!.actionId;
      }
    } else {
      const pick = prng.nextInt(legal.length);
      chosenId = legal[pick]!.actionId;
    }

    const activeSeat = state.activeSeat!;
    const res = applyActionById(state, activeSeat, chosenId, {
      invariantLevel: "production",
    });
    assert.equal(
      res.accepted,
      true,
      `Legal action "${chosenId}" rejected (${res.accepted ? "" : `${res.reason}: ${res.detail ?? ""}`})`,
    );

    steps.push(buildReplayStep(state, chosenId, res.state));
    actionTrace.push(`${activeSeat}:${chosenId}`);
    state = res.state;
  }

  return { finalState: state, steps, actionTrace };
}

function assertNoPhysicalCardLeak(obs: unknown): void {
  const serialized = JSON.stringify(obs);
  assert.equal(
    /#[01]/.test(serialized),
    false,
    `Observation leaked physical card copy suffix: ${serialized}`,
  );
}

describe("ENG3-014A: Primary Observation Projection, Replay, and Certification", () => {
  describe("Information-set invariance", () => {
    it("produces identical observation, hash, and legal actionIds when hidden opponent cards are swapped in normal play", () => {
      // Dealer = 3 => openingSeat = 0. Observer = seat 1.
      const seat1Hand: readonly PhysicalCardId[] = [
        "CA#0",
        "CT#0",
        "CK#0",
        "SA#0",
        "ST#0",
        "SK#0",
        "HA#0",
        "HK#0",
        "DQ#0",
        "DJ#0",
        "DA#0",
        "D9#0",
      ];

      // Seat 0 leads CA#1 in both deals; seats 2 and 3 have swapped hidden cards.
      const seat0HandA: readonly PhysicalCardId[] = [
        "CA#1",
        "CT#1",
        "CQ#0",
        "SQ#0",
        "HQ#0",
        "CJ#0",
        "SJ#0",
        "HJ#0",
        "DT#0",
        "DK#0",
        "H9#0",
        "S9#0",
      ];
      const seat2HandA: readonly PhysicalCardId[] = [
        "CK#1",
        "C9#0",
        "SA#1",
        "ST#1",
        "SK#1",
        "S9#1",
        "HA#1",
        "HT#0",
        "HK#1",
        "H9#1",
        "DA#1",
        "DT#1",
      ];
      const seat3HandA: readonly PhysicalCardId[] = [
        "CQ#1",
        "SQ#1",
        "HQ#1",
        "DQ#1",
        "CJ#1",
        "SJ#1",
        "HJ#1",
        "DJ#1",
        "HT#1",
        "DK#1",
        "D9#1",
        "C9#1",
      ];

      // Swap all of seat 2's and seat 3's hidden cards in deal B!
      const dealA = buildExplicitDeal(3, {
        0: seat0HandA,
        1: seat1Hand,
        2: seat2HandA,
        3: seat3HandA,
      });
      const dealB = buildExplicitDeal(3, {
        0: seat0HandA,
        1: seat1Hand,
        2: seat3HandA,
        3: seat2HandA,
      });

      let sA = createHand({
        rules: TURNIER_48_V1,
        seed: 101,
        dealer: 3,
        dealOverride: dealA,
      }).state;
      let sB = createHand({
        rules: TURNIER_48_V1,
        seed: 202,
        dealer: 3,
        dealOverride: dealB,
      }).state;

      // All 4 seats pass reservations (healthy), then seat 0 plays CA.
      for (const actionId of [
        "reservation:pass",
        "reservation:pass",
        "reservation:pass",
        "reservation:pass",
        "play:CA",
      ]) {
        sA = stepAction(sA, actionId);
        sB = stepAction(sB, actionId);
      }

      assert.equal(sA.activeSeat, 1);
      assert.equal(sB.activeSeat, 1);
      assert.notEqual(hashHandState(sA), hashHandState(sB));

      const obsA = observationFor(sA, 1);
      const obsB = observationFor(sB, 1);

      assert.deepEqual(obsA, obsB);
      assert.equal(obsA.decisionId, obsB.decisionId);
      assert.equal(hashObservation(obsA), hashObservation(obsB));
      assert.deepEqual(
        legalActionsFor(sA).map((a) => a.actionId),
        legalActionsFor(sB).map((a) => a.actionId),
      );
      assertNoPhysicalCardLeak(obsA);
    });

    it("produces identical observation and hash when physical copy suffixes (#0 vs #1) are swapped", () => {
      const dealA = buildExplicitDeal(3, {
        0: ["CA#0"],
        1: ["CA#1"],
      });
      const dealB = buildExplicitDeal(3, {
        0: ["CA#1"],
        1: ["CA#0"],
      });

      const sA = createHand({
        rules: TURNIER_48_V1,
        seed: 7,
        dealer: 3,
        dealOverride: dealA,
      }).state;
      const sB = createHand({
        rules: TURNIER_48_V1,
        seed: 7,
        dealer: 3,
        dealOverride: dealB,
      }).state;

      const obsA = observationFor(sA, 0);
      const obsB = observationFor(sB, 0);

      assert.equal(hashObservation(obsA), hashObservation(obsB));
      assert.equal(obsA.decisionId, obsB.decisionId);
      assertNoPhysicalCardLeak(obsA);
    });

    it("maintains information-set invariance during unresolved Hochzeit before clarification", () => {
      // Seat 0 holds both CQ#0 and CQ#1 and declares Hochzeit.
      // Seat 1 is the observer; seats 2 and 3 swap hidden cards (including HT#0/HT#1).
      const seat0Hand: readonly PhysicalCardId[] = [
        "CQ#0",
        "CQ#1",
        "CA#0",
        "CT#0",
        "CK#0",
        "C9#0",
        "SA#0",
        "ST#0",
        "SK#0",
        "S9#0",
        "HA#0",
        "HK#0",
      ];
      const seat1Hand: readonly PhysicalCardId[] = [
        "CA#1",
        "CT#1",
        "CK#1",
        "C9#1",
        "SA#1",
        "ST#1",
        "SK#1",
        "S9#1",
        "HA#1",
        "HK#1",
        "H9#0",
        "D9#0",
      ];
      const seat2Hand: readonly PhysicalCardId[] = [
        "HT#0",
        "SQ#0",
        "HQ#0",
        "DQ#0",
        "CJ#0",
        "SJ#0",
        "HJ#0",
        "DJ#0",
        "DA#0",
        "DT#0",
        "DK#0",
        "H9#1",
      ];
      const seat3Hand: readonly PhysicalCardId[] = [
        "HT#1",
        "SQ#1",
        "HQ#1",
        "DQ#1",
        "CJ#1",
        "SJ#1",
        "HJ#1",
        "DJ#1",
        "DA#1",
        "DT#1",
        "DK#1",
        "D9#1",
      ];

      const dealA = buildExplicitDeal(3, {
        0: seat0Hand,
        1: seat1Hand,
        2: seat2Hand,
        3: seat3Hand,
      });
      const dealB = buildExplicitDeal(3, {
        0: seat0Hand,
        1: seat1Hand,
        2: seat3Hand,
        3: seat2Hand,
      });

      let sA = createHand({
        rules: TURNIER_48_V1,
        seed: 31,
        dealer: 3,
        dealOverride: dealA,
      }).state;
      let sB = createHand({
        rules: TURNIER_48_V1,
        seed: 32,
        dealer: 3,
        dealOverride: dealB,
      }).state;

      for (const actionId of [
        "reservation:hochzeit",
        "reservation:pass",
        "reservation:pass",
        "reservation:pass",
        "play:CA",
      ]) {
        sA = stepAction(sA, actionId);
        sB = stepAction(sB, actionId);
      }

      assert.equal(sA.parties.type, "contingent");
      assert.equal(sB.parties.type, "contingent");
      assert.equal(sA.hochzeit.clarified, false);
      assert.equal(sA.activeSeat, 1);

      const obsA = observationFor(sA, 1);
      const obsB = observationFor(sB, 1);

      assert.deepEqual(obsA, obsB);
      assert.equal(hashObservation(obsA), hashObservation(obsB));
      assert.deepEqual(
        legalActionsFor(sA).map((a) => a.actionId),
        legalActionsFor(sB).map((a) => a.actionId),
      );
      // Verify no partner or hidden-parties leak exists in observation
      assert.equal(obsA.public.hochzeit.hochzeitSeat, relativeSeat(1, 0));
      assert.equal(obsA.public.hochzeit.clarified, false);
      assert.equal(obsA.public.hochzeit.partnerSeat, null);
      assert.equal(obsA.public.hochzeit.clarificationTrickIndex, null);
      assert.equal(obsA.public.hochzeit.forcedSolo, false);
      assert.equal(obsA.public.outcome, null);
      const serialized = JSON.stringify(obsA);
      assert.equal(serialized.includes("parties"), false);
    });

    it("maintains information-set invariance for a Kontra defender after different Armut exchanges", () => {
      // Seat 0 has <= 3 trumps (2 trumps: D9#0, DK#0) and declares Armut.
      // Seat 1 accepts and returns two DIFFERENT 3-card subsets in states A vs B.
      // Seat 2 (Kontra defender) must see the EXACT SAME observation and hash!
      const seat0Hand: readonly PhysicalCardId[] = [
        "D9#0",
        "DK#0",
        "CA#0",
        "CT#0",
        "CK#0",
        "C9#0",
        "SA#0",
        "ST#0",
        "SK#0",
        "S9#0",
        "HA#0",
        "HK#0",
      ];
      const seat1Hand: readonly PhysicalCardId[] = [
        "CQ#0",
        "SQ#0",
        "HQ#0",
        "DQ#0",
        "CJ#0",
        "SJ#0",
        "HJ#0",
        "DJ#0",
        "CA#1",
        "CT#1",
        "SA#1",
        "HA#1",
      ];
      const seat2Hand: readonly PhysicalCardId[] = [
        "CK#1",
        "C9#1",
        "ST#1",
        "SK#1",
        "S9#1",
        "HK#1",
        "H9#0",
        "HT#0",
        "DA#0",
        "DT#0",
        "CQ#1",
        "SQ#1",
      ];
      const seat3Hand: readonly PhysicalCardId[] = [
        "H9#1",
        "HT#1",
        "HQ#1",
        "DQ#1",
        "CJ#1",
        "SJ#1",
        "HJ#1",
        "DJ#1",
        "DA#1",
        "DT#1",
        "DK#1",
        "D9#1",
      ];

      const deal = buildExplicitDeal(3, {
        0: seat0Hand,
        1: seat1Hand,
        2: seat2Hand,
        3: seat3Hand,
      });

      let sA = createHand({
        rules: WEBSITE_48_V1,
        seed: 55,
        dealer: 3,
        dealOverride: deal,
      }).state;
      let sB = createHand({
        rules: WEBSITE_48_V1,
        seed: 55,
        dealer: 3,
        dealOverride: deal,
      }).state;

      // Reservations: seat 0 declares Armut; others healthy.
      for (const actionId of [
        "reservation:armut",
        "reservation:pass",
        "reservation:pass",
        "reservation:pass",
      ]) {
        sA = stepAction(sA, actionId);
        sB = stepAction(sB, actionId);
      }

      // Seat 0 offers 2 different 3-card subsets (both containing all 2 trumps: DK, D9)
      const offerLegal = legalActionsFor(sA);
      assert.ok(offerLegal.length >= 2);
      sA = stepAction(sA, offerLegal[0]!.actionId);
      sB = stepAction(sB, offerLegal[1]!.actionId);

      // Seat 1 accepts in both
      sA = stepAction(sA, "poverty:accept");
      sB = stepAction(sB, "poverty:accept");

      // Seat 1 returns 2 different 3-card subsets
      const returnLegalA = legalActionsFor(sA);
      const returnLegalB = legalActionsFor(sB);
      sA = stepAction(sA, returnLegalA[0]!.actionId);
      sB = stepAction(sB, returnLegalB[returnLegalB.length - 1]!.actionId);

      assert.equal(sA.phase, "play");
      assert.equal(sB.phase, "play");
      assert.notEqual(hashHandState(sA), hashHandState(sB));

      // Kontra seats 2 and 3 must have IDENTICAL observations across sA and sB!
      for (const kontraSeat of [2, 3] as const) {
        const obsA = observationFor(sA, kontraSeat);
        const obsB = observationFor(sB, kontraSeat);
        assert.deepEqual(obsA, obsB);
        assert.equal(hashObservation(obsA), hashObservation(obsB));
        assert.equal(obsA.decisionId, obsB.decisionId);
        assert.deepEqual(obsA.private.exchangeMemory, []);
      }

      // Armut seat 0 and partner seat 1 MUST see their own exchange memory and NO cards_dealt!
      const obsArmutA = observationFor(sA, 0);
      const obsPartnerA = observationFor(sA, 1);

      assert.equal(obsArmutA.private.exchangeMemory.length, 2);
      assert.equal(obsArmutA.private.exchangeMemory[0]!.type, "cards_given");
      assert.equal(obsArmutA.private.exchangeMemory[1]!.type, "cards_received");
      assert.equal(obsArmutA.private.exchangeMemory[0]!.cards.length, 3);
      assert.equal(obsArmutA.private.exchangeMemory[1]!.cards.length, 3);

      assert.equal(obsPartnerA.private.exchangeMemory.length, 2);
      assert.equal(
        obsPartnerA.private.exchangeMemory[0]!.type,
        "cards_received",
      );
      assert.equal(obsPartnerA.private.exchangeMemory[1]!.type, "cards_given");
      assert.deepEqual(
        obsArmutA.private.exchangeMemory[0]!.cards,
        obsPartnerA.private.exchangeMemory[0]!.cards,
      );
      assert.deepEqual(
        obsArmutA.private.exchangeMemory[1]!.cards,
        obsPartnerA.private.exchangeMemory[1]!.cards,
      );

      for (const seat of SEATS) {
        const obs = observationFor(sA, seat);
        assertNoPhysicalCardLeak(obs);
        for (const mem of obs.private.exchangeMemory) {
          assert.notEqual(mem.type, "cards_dealt");
        }
      }
    });
  });

  describe("Relative-seat rotation and mutation isolation", () => {
    it("rotates all public event seats relative to each observer (0 = self)", () => {
      const initial = createHand({
        rules: TURNIER_48_V1,
        seed: 1234,
        dealer: 2, // openingSeat = 3
      }).state;

      // Play through reservations and 1 full trick so we have reservation, card_played, trick_completed, meta_pass
      let state = initial;
      for (let i = 0; i < 4; i += 1) {
        state = stepAction(state, "reservation:pass");
      }
      // Play 4 cards (passing meta if offered)
      let cardsPlayed = 0;
      while (cardsPlayed < 4 && !isHandCompleted(state)) {
        const legal = legalActionsFor(state);
        const passAction = legal.find((a) => a.actionId === "meta:pass");
        if (passAction) {
          state = stepAction(state, passAction.actionId);
        } else {
          const playAction = legal.find((a) => a.actionId.startsWith("play:"));
          assert.ok(playAction);
          state = stepAction(state, playAction.actionId);
          cardsPlayed += 1;
        }
      }

      assert.equal(state.tricks.length, 1);

      for (const observer of SEATS) {
        const obs = observationFor(state, observer);
        assert.equal(obs.schema, OBSERVATION_SCHEMA_V3);
        assert.equal(obs.actor, 0);
        assert.equal(obs.rulesetId, TURNIER_48_V1.id);
        assert.equal(obs.phase, state.phase);
        assert.equal(obs.public.history.length, state.publicEventLog.length);
        assertNoPhysicalCardLeak(obs);

        for (let i = 0; i < state.publicEventLog.length; i += 1) {
          const raw = state.publicEventLog[i]!;
          const proj = obs.public.history[i]!;
          assert.equal(proj.type, raw.type);

          if ("seat" in raw && "seat" in proj) {
            assert.equal(proj.seat, relativeSeat(observer, raw.seat));
          }
          if ("leader" in raw && "leader" in proj) {
            assert.equal(proj.leader, relativeSeat(observer, raw.leader));
          }
          if ("winner" in raw && "winner" in proj) {
            assert.equal(proj.winner, relativeSeat(observer, raw.winner));
          }
        }

        assert.equal(obs.public.completedTrickCount, 1);
        assert.equal(obs.public.currentTrick, null);
        for (const rel of SEATS) {
          assert.equal(obs.public.handCounts[rel], 11);
        }
        const trick0 = state.tricks[0]!;
        assert.equal(
          obs.public.pointsBySeat[relativeSeat(observer, trick0.winner!)],
          trick0.points,
        );
      }
    });

    it("deeply freezes observations and isolates authoritative state from mutation", () => {
      const { state } = createHand({
        rules: WEBSITE_48_V1,
        seed: 77,
        dealer: 0,
      });
      const beforeHash = hashHandState(state);
      const obs = observationFor(state, 1);

      assert.equal(Object.isFrozen(obs), true);
      assert.equal(Object.isFrozen(obs.public), true);
      assert.equal(Object.isFrozen(obs.public.history), true);
      assert.equal(Object.isFrozen(obs.private), true);
      assert.equal(Object.isFrozen(obs.private.hand), true);
      assert.equal(Object.isFrozen(obs.private.exchangeMemory), true);

      assert.throws(() => {
        (obs as unknown as { actor: number }).actor = 2;
      }, TypeError);
      assert.throws(() => {
        (obs.private.hand as unknown as string[]).push("CA");
      }, TypeError);

      // Mutating a deep clone must not affect state
      const cloned = structuredClone(obs) as unknown as {
        actor: number;
        private: { hand: string[] };
      };
      cloned.actor = 3;
      cloned.private.hand.pop();

      assert.equal(hashHandState(state), beforeHash);
      assert.equal(observationFor(state, 1).actor, 0);
    });

    it("exposes public contract, publicSoloSeat, dealer, openingSeat, and activeSeat while hiding silent solo", () => {
      const seat0Hand: readonly PhysicalCardId[] = [
        "CQ#0",
        "CQ#1",
        "CA#0",
        "CT#0",
        "CK#0",
        "C9#0",
        "SA#0",
        "ST#0",
        "SK#0",
        "S9#0",
        "HA#0",
        "HK#0",
      ];

      // 1. Step-0 dealer / openingSeat / activeSeat distinction
      const dealDealer3 = buildExplicitDeal(3, { 0: seat0Hand });
      const dealDealer0 = buildExplicitDeal(0, { 0: seat0Hand });
      const stateDealer3 = createHand({
        rules: TURNIER_48_V1,
        seed: 701,
        dealer: 3,
        dealOverride: dealDealer3,
      }).state;
      const stateDealer0 = createHand({
        rules: TURNIER_48_V1,
        seed: 701,
        dealer: 0,
        dealOverride: dealDealer0,
      }).state;

      const obsD3 = observationFor(stateDealer3, 0);
      const obsD0 = observationFor(stateDealer0, 0);
      assert.equal(obsD3.public.dealer, 3);
      assert.equal(obsD3.public.openingSeat, 0);
      assert.equal(obsD3.public.activeSeat, 0);
      assert.equal(obsD3.public.contract, null);
      assert.equal(obsD3.public.publicSoloSeat, null);

      assert.equal(obsD0.public.dealer, 0);
      assert.equal(obsD0.public.openingSeat, 1);
      assert.equal(obsD0.public.activeSeat, 1);
      assert.equal(obsD0.public.contract, null);
      assert.equal(obsD0.public.publicSoloSeat, null);

      assert.notEqual(obsD3.decisionId, obsD0.decisionId);
      assert.notEqual(hashObservation(obsD3), hashObservation(obsD0));

      // 2. Distinct solo families (queens vs fleischlos)
      let queensState = stateDealer3;
      let fleischlosState = stateDealer3;
      queensState = stepAction(queensState, "reservation:solo:queens");
      fleischlosState = stepAction(
        fleischlosState,
        "reservation:solo:fleischlos",
      );
      for (let i = 0; i < 3; i += 1) {
        queensState = stepAction(queensState, "reservation:pass");
        fleischlosState = stepAction(fleischlosState, "reservation:pass");
      }

      const obsQueens = observationFor(queensState, 1);
      const obsFleischlos = observationFor(fleischlosState, 1);
      assert.deepEqual(obsQueens.public.contract, {
        type: "solo",
        family: "queens",
      });
      assert.deepEqual(obsFleischlos.public.contract, {
        type: "solo",
        family: "fleischlos",
      });
      assert.equal(obsQueens.public.publicSoloSeat, relativeSeat(1, 0));
      assert.equal(obsFleischlos.public.publicSoloSeat, relativeSeat(1, 0));
      assert.notEqual(obsQueens.decisionId, obsFleischlos.decisionId);
      assert.notEqual(
        hashObservation(obsQueens),
        hashObservation(obsFleischlos),
      );

      // 3. Distinct publicSoloSeat under soloLeader: "forehand"
      let soloSeat1State = stateDealer3;
      soloSeat1State = stepAction(soloSeat1State, "reservation:pass");
      soloSeat1State = stepAction(soloSeat1State, "reservation:solo:queens");
      soloSeat1State = stepAction(soloSeat1State, "reservation:pass");
      soloSeat1State = stepAction(soloSeat1State, "reservation:pass");

      assert.equal(queensState.activeSeat, 0);
      assert.equal(soloSeat1State.activeSeat, 0);

      const obsSolo0 = observationFor(queensState, 2);
      const obsSolo1 = observationFor(soloSeat1State, 2);
      assert.equal(obsSolo0.public.publicSoloSeat, relativeSeat(2, 0));
      assert.equal(obsSolo1.public.publicSoloSeat, relativeSeat(2, 1));
      assert.notEqual(
        obsSolo0.public.publicSoloSeat,
        obsSolo1.public.publicSoloSeat,
      );
      assert.notEqual(obsSolo0.decisionId, obsSolo1.decisionId);
      assert.notEqual(hashObservation(obsSolo0), hashObservation(obsSolo1));

      // 4. Silent solo stays hidden (contract = normal, publicSoloSeat = null)
      let silentSoloState = stateDealer3;
      for (let i = 0; i < 4; i += 1) {
        silentSoloState = stepAction(silentSoloState, "reservation:pass");
      }
      assert.equal(silentSoloState.parties.type, "resolved");
      if (silentSoloState.parties.type === "resolved") {
        assert.equal(silentSoloState.parties.soloSeat, 0);
      }
      for (const observer of SEATS) {
        const obs = observationFor(silentSoloState, observer);
        assert.deepEqual(obs.public.contract, { type: "normal" });
        assert.equal(obs.public.publicSoloSeat, null);
        assert.equal(obs.public.hochzeit.hochzeitSeat, null);
        assert.equal(obs.public.hochzeit.forcedSolo, false);
        assert.equal(obs.public.outcome, null);
      }

      // After playing silent solo to completion, revealedParties exposes soloSeat ONLY in terminal outcome
      const { finalState: completedSilentSolo } = playToCompletion(
        silentSoloState,
        709,
      );
      assert.equal(completedSilentSolo.phase, "completed");
      for (const observer of SEATS) {
        const obs = observationFor(completedSilentSolo, observer);
        assert.equal(obs.public.outcome?.type, "settled");
        if (obs.public.outcome?.type === "settled") {
          assert.equal(
            obs.public.outcome.revealedParties.soloSeat,
            relativeSeat(observer, 0),
          );
          assert.deepEqual(obs.public.outcome.revealedParties.re, [
            relativeSeat(observer, 0),
          ]);
          const u = obs.public.outcome.utilityByRelativeSeat;
          assert.equal(u[0] + u[1] + u[2] + u[3], 0);
        }
      }
    });

    it("exposes poverty.trumpCountOffered during poverty_acceptance with distinct decisionIds for 0 vs 3 trumps", () => {
      // Seat 0 holds 0 trumps in deal0, and 3 trumps in deal3; seat 1 holds the same hand in both.
      const seat1Hand: readonly PhysicalCardId[] = [
        "CQ#0",
        "SQ#0",
        "HQ#0",
        "DQ#0",
        "CJ#0",
        "SJ#0",
        "HJ#0",
        "DJ#0",
        "CA#1",
        "CT#1",
        "SA#1",
        "HA#1",
      ];
      const seat0ZeroTrumps: readonly PhysicalCardId[] = [
        "CA#0",
        "CT#0",
        "CK#0",
        "C9#0",
        "SA#0",
        "ST#0",
        "SK#0",
        "S9#0",
        "HA#0",
        "HK#0",
        "H9#0",
        "CK#1",
      ];
      const seat0ThreeTrumps: readonly PhysicalCardId[] = [
        "D9#0",
        "DK#0",
        "DT#0",
        "CA#0",
        "CT#0",
        "CK#0",
        "C9#0",
        "SA#0",
        "ST#0",
        "SK#0",
        "S9#0",
        "HA#0",
      ];

      const deal0 = buildExplicitDeal(3, { 0: seat0ZeroTrumps, 1: seat1Hand });
      const deal3 = buildExplicitDeal(3, { 0: seat0ThreeTrumps, 1: seat1Hand });

      let s0 = createHand({
        rules: WEBSITE_48_V1,
        seed: 810,
        dealer: 3,
        dealOverride: deal0,
      }).state;
      let s3 = createHand({
        rules: WEBSITE_48_V1,
        seed: 810,
        dealer: 3,
        dealOverride: deal3,
      }).state;

      for (const actionId of [
        "reservation:armut",
        "reservation:pass",
        "reservation:pass",
        "reservation:pass",
      ]) {
        s0 = stepAction(s0, actionId);
        s3 = stepAction(s3, actionId);
      }

      // Seat 0 offers 3 cards (0 trumps in s0, 3 trumps in s3)
      s0 = stepAction(s0, legalActionsFor(s0)[0]!.actionId);
      s3 = stepAction(s3, legalActionsFor(s3)[0]!.actionId);

      assert.equal(s0.phase, "poverty_acceptance");
      assert.equal(s3.phase, "poverty_acceptance");
      assert.equal(s0.activeSeat, 1);
      assert.equal(s3.activeSeat, 1);

      const obs0 = observationFor(s0, 1);
      const obs3 = observationFor(s3, 1);

      assert.equal(obs0.public.poverty.trumpCountOffered, 0);
      assert.equal(obs3.public.poverty.trumpCountOffered, 3);
      assert.equal(obs0.public.poverty.exchangeStage, "awaiting_acceptance");
      assert.equal(obs3.public.poverty.exchangeStage, "awaiting_acceptance");
      assert.equal(obs0.public.poverty.armutSeat, relativeSeat(1, 0));
      assert.notEqual(obs0.decisionId, obs3.decisionId);
      assert.notEqual(hashObservation(obs0), hashObservation(obs3));
      assert.ok(
        obs3.public.history.some(
          (e) =>
            e.type === "poverty_offered" &&
            e.seat === relativeSeat(1, 0) &&
            e.trumpCount === 3,
        ),
      );
    });

    it("projects hochzeit_clarified, hochzeit_silent_solo, public.hochzeit, currentTrick, and publicVoidSuits accurately", () => {
      // Case 1: Hochzeit clarified on trick 0 (seat 1 wins foreign trick)
      {
        const deal = buildExplicitDeal(3, {
          0: ["CQ#0", "CQ#1", "C9#0", "C9#1", "S9#0", "S9#1"],
          1: ["HT#0", "HT#1", "CA#0", "CA#1"],
          2: ["DA#0"],
          3: ["DA#1"],
        });
        let s = createHand({
          rules: TURNIER_48_V1,
          seed: 820,
          dealer: 3,
          dealOverride: deal,
        }).state;
        for (const actionId of [
          "reservation:hochzeit",
          "reservation:pass",
          "reservation:pass",
          "reservation:pass",
        ]) {
          s = stepAction(s, actionId);
        }
        // Seat 0 leads C9 -> inspect mid-trick currentTrick
        s = stepAction(s, "play:C9");
        const midObs = observationFor(s, 1);
        assert.notEqual(midObs.public.currentTrick, null);
        assert.equal(midObs.public.currentTrick!.trickIndex, 0);
        assert.equal(midObs.public.currentTrick!.leader, relativeSeat(1, 0));
        assert.deepEqual(midObs.public.currentTrick!.plays, [
          { seat: relativeSeat(1, 0), card: "C9" },
        ]);
        assert.equal(midObs.public.handCounts[relativeSeat(1, 0)], 11);
        assert.equal(midObs.public.handCounts[0], 12);

        // Seat 1 plays CA, seats 2 and 3 play first legal play_card
        s = stepAction(s, "play:CA");
        while (s.tricks.length === 0) {
          const play = legalActionsFor(s).find((a) =>
            a.actionId.startsWith("play:"),
          )!;
          s = stepAction(s, play.actionId);
        }

        const afterTrick0 = observationFor(s, 2);
        assert.equal(afterTrick0.public.hochzeit.clarified, true);
        assert.equal(afterTrick0.public.hochzeit.forcedSolo, false);
        assert.equal(afterTrick0.public.hochzeit.clarificationTrickIndex, 0);
        assert.equal(
          afterTrick0.public.hochzeit.partnerSeat,
          relativeSeat(2, s.hochzeit.partnerSeat!),
        );
        assert.equal(afterTrick0.public.publicSoloSeat, null);
        assert.ok(
          afterTrick0.public.history.some(
            (e) =>
              e.type === "hochzeit_clarified" &&
              e.hochzeitSeat === relativeSeat(2, 0) &&
              e.partnerSeat === relativeSeat(2, s.hochzeit.partnerSeat!) &&
              e.trickIndex === 0,
          ),
        );
        // Verify publicVoidSuits matches authoritative state rotated to observer 2
        for (const seat of SEATS) {
          assert.deepEqual(
            afterTrick0.public.publicVoidSuits[relativeSeat(2, seat)],
            s.publicVoidSuits[seat],
          );
        }
      }

      // Case 2: Unresolved Hochzeit becomes forced silent solo with publicSoloSeat populated
      {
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
        let s = createHand({
          rules: TURNIER_48_V1,
          seed: 821,
          dealer: 3,
          dealOverride: deal,
        }).state;
        for (const actionId of [
          "reservation:hochzeit",
          "reservation:pass",
          "reservation:pass",
          "reservation:pass",
        ]) {
          s = stepAction(s, actionId);
        }
        while (s.tricks.length < 3) {
          const legal = legalActionsFor(s);
          if (s.activeSeat === 0) {
            const top =
              legal.find((a) => a.actionId === "play:HT") ??
              legal.find((a) => a.actionId === "play:CQ") ??
              legal.find((a) => a.actionId === "play:SQ")!;
            s = stepAction(s, top.actionId);
          } else {
            const play = legal.find((a) => a.actionId.startsWith("play:"))!;
            s = stepAction(s, play.actionId);
          }
        }
        const obs = observationFor(s, 1);
        assert.equal(obs.public.hochzeit.clarified, true);
        assert.equal(obs.public.hochzeit.forcedSolo, true);
        assert.equal(obs.public.hochzeit.partnerSeat, null);
        assert.equal(obs.public.publicSoloSeat, relativeSeat(1, 0));
        assert.ok(
          obs.public.history.some(
            (e) =>
              e.type === "hochzeit_silent_solo" &&
              e.hochzeitSeat === relativeSeat(1, 0) &&
              e.trickIndex === 2,
          ),
        );
      }
    });
  });

  it("keeps a website Hochzeit unresolved after a foreign trump-led win", () => {
    const initial = createHand({
      rules: WEBSITE_48_V1,
      seed: 45,
      dealer: 0,
    }).state;
    const state = [
      "reservation:pass",
      "reservation:hochzeit",
      "reservation:pass",
      "reservation:pass",
      "play:HT",
      "play:CQ",
      "play:CJ",
      "play:HJ",
    ].reduce((current, actionId) => stepAction(current, actionId), initial);

    assert.equal(state.hochzeit.hochzeitSeat, 2);
    assert.equal(state.tricks[0]?.winner, 1);
    assert.equal(state.hochzeit.clarified, false);
    assert.equal(state.hochzeit.partnerSeat, null);
  });

  describe("Golden replays and fail-closed corruption detection", () => {
    it("replays a raw play that names the second physical copy", () => {
      const initial = createHand({
        rules: WEBSITE_48_V1,
        seed: 0,
        dealer: 0,
      }).state;
      const steps: ReplayStepV3[] = [];
      let state = initial;
      for (let seatIndex = 0; seatIndex < 4; seatIndex += 1) {
        state = stepAction(state, "reservation:pass", steps);
      }

      const seat = state.activeSeat!;
      assert.ok(state.hands[seat].includes("CJ#0"));
      assert.ok(state.hands[seat].includes("CJ#1"));
      const result = applyAction(state, seat, {
        type: "play_card",
        card: "CJ#1",
      });
      assert.equal(result.accepted, true);
      steps.push(buildReplayStep(state, "play:CJ", result.state));
      assert.equal(
        executeReplay(recordHandReplay(initial, steps)).finalStateHash,
        hashHandState(result.state),
      );
    });

    it("replays normal, solo, Hochzeit, Armut, and throw hands identically", () => {
      // 1. Normal hand
      {
        const initial = createHand({
          rules: TURNIER_48_V1,
          seed: 42,
          dealer: 0,
        }).state;
        const { finalState, steps } = playToCompletion(initial, 42, {
          preferredFirstActions: [
            "reservation:pass",
            "reservation:pass",
            "reservation:pass",
            "reservation:pass",
          ],
        });
        const replay = recordHandReplay(initial, steps);
        assert.equal(replay.replaySchema, REPLAY_SCHEMA_V3);
        const executed = executeReplay(replay, {
          expectedRuleset: TURNIER_48_V1,
          invariantLevel: "development",
        });
        assert.equal(executed.finalStateHash, hashHandState(finalState));
        assert.deepEqual(
          executed.finalState.publicEventLog,
          finalState.publicEventLog,
        );
        assert.deepEqual(
          inspectSettlement(executed.finalState),
          inspectSettlement(finalState),
        );
        assert.equal(executed.replayHash, hashReplay(replay));
      }

      // 2. Solo hand
      {
        const initial = createHand({
          rules: TURNIER_48_V1,
          seed: 99,
          dealer: 1,
        }).state;
        const { finalState, steps } = playToCompletion(initial, 99, {
          preferredFirstActions: [
            "reservation:solo:queens",
            "reservation:pass",
            "reservation:pass",
            "reservation:pass",
          ],
        });
        assert.equal(finalState.contract?.type, "solo");
        const replay = recordHandReplay(initial, steps);
        const executed = executeReplay(replay, {
          expectedRuleset: TURNIER_48_V1,
        });
        assert.equal(executed.finalStateHash, hashHandState(finalState));
        assert.deepEqual(
          inspectSettlement(executed.finalState),
          inspectSettlement(finalState),
        );
      }

      // 3. Hochzeit hand
      {
        const deal = buildExplicitDeal(3, {
          0: [
            "CQ#0",
            "CQ#1",
            "CA#0",
            "CT#0",
            "CK#0",
            "C9#0",
            "SA#0",
            "ST#0",
            "SK#0",
            "S9#0",
            "HA#0",
            "HK#0",
          ],
        });
        const initial = createHand({
          rules: TURNIER_48_V1,
          seed: 303,
          dealer: 3,
          dealOverride: deal,
        }).state;
        const { finalState, steps } = playToCompletion(initial, 303, {
          preferredFirstActions: [
            "reservation:hochzeit",
            "reservation:pass",
            "reservation:pass",
            "reservation:pass",
          ],
        });
        assert.equal(finalState.contract?.type, "hochzeit");
        const replay = recordHandReplay(initial, steps);
        const executed = executeReplay(replay, {
          expectedRuleset: TURNIER_48_V1,
          dealOverride: deal,
        });
        assert.equal(executed.finalStateHash, hashHandState(finalState));
        assert.deepEqual(
          inspectSettlement(executed.finalState),
          inspectSettlement(finalState),
        );
      }

      // 4. Armut hand (accepted & settled, on WEBSITE_48_V1)
      {
        const deal = buildExplicitDeal(3, {
          0: [
            "D9#0",
            "DK#0",
            "CA#0",
            "CT#0",
            "CK#0",
            "C9#0",
            "SA#0",
            "ST#0",
            "SK#0",
            "S9#0",
            "HA#0",
            "HK#0",
          ],
        });
        const initial = createHand({
          rules: WEBSITE_48_V1,
          seed: 404,
          dealer: 3,
          dealOverride: deal,
        }).state;
        const steps: ReplayStepV3[] = [];
        let state = initial;
        for (const actionId of [
          "reservation:armut",
          "reservation:pass",
          "reservation:pass",
          "reservation:pass",
        ]) {
          state = stepAction(state, actionId, steps);
        }
        const offerId = legalActionsFor(state)[0]!.actionId;
        state = stepAction(state, offerId, steps);
        state = stepAction(state, "poverty:accept", steps);
        const returnId = legalActionsFor(state)[0]!.actionId;
        state = stepAction(state, returnId, steps);

        const rest = playToCompletion(state, 404);
        const allSteps = [...steps, ...rest.steps];
        assert.equal(rest.finalState.contract?.type, "armut");
        const replay = recordHandReplay(initial, allSteps);
        const executed = executeReplay(replay, {
          expectedRuleset: WEBSITE_48_V1,
          dealOverride: deal,
        });
        assert.equal(executed.finalStateHash, hashHandState(rest.finalState));
        assert.deepEqual(
          inspectSettlement(executed.finalState),
          inspectSettlement(rest.finalState),
        );
      }

      // 5. Throw hand (5 nines on WEBSITE_48_V1)
      {
        const deal = buildExplicitDeal(3, {
          0: [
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
            "DA#0",
            "DT#0",
          ],
        });
        const initial = createHand({
          rules: WEBSITE_48_V1,
          seed: 505,
          dealer: 3,
          dealOverride: deal,
        }).state;
        const { finalState, steps } = playToCompletion(initial, 505, {
          preferredFirstActions: [
            "reservation:throw",
            "reservation:pass",
            "reservation:pass",
            "reservation:pass",
          ],
        });
        assert.equal(finalState.outcome?.type, "redeal");
        if (finalState.outcome?.type === "redeal") {
          assert.equal(finalState.outcome.reason, "throw");
        }
        const replay = recordHandReplay(initial, steps);
        const executed = executeReplay(replay, {
          expectedRuleset: WEBSITE_48_V1,
          dealOverride: deal,
        });
        assert.equal(executed.finalStateHash, hashHandState(finalState));
        assert.equal(inspectSettlement(executed.finalState), null);
      }
    });

    it("omits stepHash when not provided and preserves it when provided", () => {
      const initial = createHand({
        rules: TURNIER_48_V1,
        seed: 12,
        dealer: 0,
      }).state;
      const next = stepAction(initial, "reservation:pass");

      const withoutHash = buildReplayStep(initial, "reservation:pass", next);
      assert.equal("stepHash" in withoutHash, false);

      const withHash = buildReplayStep(
        initial,
        "reservation:pass",
        next,
        "sha256:custom-step-hash",
      );
      assert.equal(withHash.stepHash, "sha256:custom-step-hash");

      const replayWithout = recordHandReplay(initial, [withoutHash]);
      const replayWith = recordHandReplay(initial, [withHash]);
      assert.notEqual(hashReplay(replayWithout), hashReplay(replayWith));
    });

    it("fails closed with ReplayError on corrupted steps, hashes, schemas, or ruleset mismatches", () => {
      const initial = createHand({
        rules: TURNIER_48_V1,
        seed: 88,
        dealer: 0,
      }).state;
      const { steps } = playToCompletion(initial, 88, {
        preferredFirstActions: [
          "reservation:pass",
          "reservation:pass",
          "reservation:pass",
          "reservation:pass",
        ],
      });
      const validReplay = recordHandReplay(initial, steps);

      // 1. Swapping two steps -> HASH_MISMATCH
      {
        const swappedSteps = [...validReplay.steps];
        const tmp = swappedSteps[0]!;
        swappedSteps[0] = swappedSteps[1]!;
        swappedSteps[1] = tmp;
        const corrupted: AuthoritativeGameReplayV3 = {
          ...validReplay,
          steps: swappedSteps,
        };
        assert.throws(
          () => executeReplay(corrupted),
          (err: unknown) =>
            err instanceof ReplayError && err.code === "HASH_MISMATCH",
        );
      }

      // 2. Tampering actionId to an illegal action -> ILLEGAL_STEP
      {
        const tamperedSteps = validReplay.steps.map((s, idx) =>
          idx === 0 ? { ...s, actionId: "play:CA" } : s,
        );
        const corrupted: AuthoritativeGameReplayV3 = {
          ...validReplay,
          steps: tamperedSteps,
        };
        assert.throws(
          () => executeReplay(corrupted),
          (err: unknown) =>
            err instanceof ReplayError && err.code === "ILLEGAL_STEP",
        );
      }

      // 3. Tampering stateHashAfter -> HASH_MISMATCH
      {
        const tamperedSteps = validReplay.steps.map((s, idx) =>
          idx === 0 ? { ...s, stateHashAfter: "sha256:0000000000000000" } : s,
        );
        const corrupted: AuthoritativeGameReplayV3 = {
          ...validReplay,
          steps: tamperedSteps,
        };
        assert.throws(
          () => executeReplay(corrupted),
          (err: unknown) =>
            err instanceof ReplayError && err.code === "HASH_MISMATCH",
        );
      }

      // 4. Wrong replaySchema -> INVALID_SCHEMA
      {
        const badSchema = {
          ...validReplay,
          replaySchema: "doko-replay-v2",
        } as unknown as AuthoritativeGameReplayV3;
        assert.throws(
          () => executeReplay(badSchema),
          (err: unknown) =>
            err instanceof ReplayError && err.code === "INVALID_SCHEMA",
        );
      }

      // 5. Wrong definition.engineSchema -> INVALID_SCHEMA
      {
        const badEngineSchema = {
          ...validReplay,
          definition: {
            ...validReplay.definition,
            engineSchema: "doko-engine-v2",
          },
        } as unknown as AuthoritativeGameReplayV3;
        assert.throws(
          () => executeReplay(badEngineSchema),
          (err: unknown) =>
            err instanceof ReplayError && err.code === "INVALID_SCHEMA",
        );
      }

      // 6. Mismatched expectedRuleset -> RULESET_MISMATCH
      assert.throws(
        () => executeReplay(validReplay, { expectedRuleset: WEBSITE_48_V1 }),
        (err: unknown) =>
          err instanceof ReplayError && err.code === "RULESET_MISMATCH",
      );

      // 7. Mismatched definition.rulesetHash vs definition.rules.hash -> RULESET_MISMATCH
      {
        const tamperedDef: AuthoritativeGameReplayV3 = {
          ...validReplay,
          definition: {
            ...validReplay.definition,
            rulesetHash: "sha256:tampered",
          },
        };
        assert.throws(
          () => executeReplay(tamperedDef),
          (err: unknown) =>
            err instanceof ReplayError && err.code === "RULESET_MISMATCH",
        );
      }
    });

    it("rejects tampered rules, mismatched engineVersion, empty stepHash, and unserializable payloads with ReplayError", () => {
      const initial = createHand({
        rules: TURNIER_48_V1,
        seed: 89,
        dealer: 0,
      }).state;
      const { steps } = playToCompletion(initial, 89, {
        preferredFirstActions: [
          "reservation:pass",
          "reservation:pass",
          "reservation:pass",
          "reservation:pass",
        ],
      });
      const validReplay = recordHandReplay(initial, steps);

      // 1. Tampered definition.rules.spec keeping original id/hash and expectedRuleset -> MALFORMED_REPLAY
      {
        const tamperedSpecReplay: AuthoritativeGameReplayV3 = {
          ...validReplay,
          definition: {
            ...validReplay.definition,
            rules: {
              ...validReplay.definition.rules,
              spec: {
                ...validReplay.definition.rules.spec,
                scoring: {
                  ...validReplay.definition.rules.spec.scoring,
                  againstTheOldBonus: false,
                },
              },
            },
          },
        };
        assert.throws(
          () =>
            executeReplay(tamperedSpecReplay, {
              expectedRuleset: TURNIER_48_V1,
            }),
          (err: unknown) =>
            err instanceof ReplayError && err.code === "MALFORMED_REPLAY",
        );
      }

      // 2. Tampered definition.rules.derived keeping original id/hash and expectedRuleset -> MALFORMED_REPLAY
      {
        const tamperedDerivedReplay: AuthoritativeGameReplayV3 = {
          ...validReplay,
          definition: {
            ...validReplay.definition,
            rules: {
              ...validReplay.definition.rules,
              derived: {
                ...validReplay.definition.rules.derived,
                phases: {
                  ...validReplay.definition.rules.derived.phases,
                  schweineEnabled: true,
                },
              },
            },
          },
        };
        assert.throws(
          () =>
            executeReplay(tamperedDerivedReplay, {
              expectedRuleset: TURNIER_48_V1,
            }),
          (err: unknown) =>
            err instanceof ReplayError && err.code === "MALFORMED_REPLAY",
        );
      }

      // 3. Patch engineVersion bump is accepted; major mismatch / malformed semver -> INVALID_SCHEMA
      {
        const patchBumpReplay: AuthoritativeGameReplayV3 = {
          ...validReplay,
          engineVersion: "3.0.1",
        };
        const executedPatch = executeReplay(patchBumpReplay, {
          expectedRuleset: TURNIER_48_V1,
        });
        assert.equal(
          executedPatch.finalStateHash,
          executeReplay(validReplay, { expectedRuleset: TURNIER_48_V1 })
            .finalStateHash,
        );
      }
      for (const badVersion of ["2.9.9", "4.0.0", "3.0", "", "v3.0.0"]) {
        const badVersionReplay = {
          ...validReplay,
          engineVersion: badVersion,
        } as unknown as AuthoritativeGameReplayV3;
        assert.throws(
          () => executeReplay(badVersionReplay),
          (err: unknown) =>
            err instanceof ReplayError && err.code === "INVALID_SCHEMA",
        );
      }

      // 3b. Non-plain objects (Date, Map) rejected with MALFORMED_REPLAY
      for (const nonPlain of [new Date(), new Map()]) {
        assert.throws(
          () => executeReplay(nonPlain as unknown as AuthoritativeGameReplayV3),
          (err: unknown) =>
            err instanceof ReplayError && err.code === "MALFORMED_REPLAY",
        );
      }

      // 4. Empty stepHash: "" rejected in buildReplayStep and executeReplay -> MALFORMED_REPLAY
      {
        const next = stepAction(initial, "reservation:pass");
        assert.throws(
          () => buildReplayStep(initial, "reservation:pass", next, ""),
          (err: unknown) =>
            err instanceof ReplayError && err.code === "MALFORMED_REPLAY",
        );

        const emptyStepHashReplay: AuthoritativeGameReplayV3 = {
          ...validReplay,
          steps: validReplay.steps.map((s, idx) =>
            idx === 0 ? { ...s, stepHash: "" } : s,
          ),
        };
        assert.throws(
          () => executeReplay(emptyStepHashReplay),
          (err: unknown) =>
            err instanceof ReplayError && err.code === "MALFORMED_REPLAY",
        );
      }

      // 5. Explicit { stepHash: undefined } is normalized cleanly without uncaught CanonicalCodecError
      {
        const undefinedStepHashReplay = {
          ...validReplay,
          steps: validReplay.steps.map((s, idx) =>
            idx === 0 ? { ...s, stepHash: undefined } : s,
          ),
        } as unknown as AuthoritativeGameReplayV3;
        const executed = executeReplay(undefinedStepHashReplay, {
          expectedRuleset: TURNIER_48_V1,
        });
        assert.equal(executed.replayHash, hashReplay(validReplay));
      }

      // 6. Unserializable undefined property on definition -> ReplayError("MALFORMED_REPLAY"), never CanonicalCodecError
      {
        const badDefinitionReplay = {
          ...validReplay,
          definition: {
            ...validReplay.definition,
            extra: undefined,
          },
        } as unknown as AuthoritativeGameReplayV3;
        assert.throws(
          () => executeReplay(badDefinitionReplay),
          (err: unknown) =>
            err instanceof ReplayError && err.code === "MALFORMED_REPLAY",
        );
      }
    });
  });

  describe("Generated-hand certification sweep (200 seeded hands)", () => {
    const PACKS: readonly CompiledRulesetV3[] = [WEBSITE_48_V1, TURNIER_48_V1];
    const HANDS_PER_PACK = 100;

    for (const pack of PACKS) {
      it(`certifies ${HANDS_PER_PACK} seeded hands on ${pack.id} with deterministic replays and zero-sum settlement`, () => {
        let settledCount = 0;
        let redealCount = 0;
        let replayedCount = 0;
        const contractCounts: Record<string, number> = {
          normal: 0,
          solo: 0,
          hochzeit: 0,
          armut: 0,
          redeal: 0,
        };

        for (let i = 0; i < HANDS_PER_PACK; i += 1) {
          const seed = 10_000 + i;
          const dealer = (i % 4) as Seat;
          let actionTrace: readonly string[] = [];

          try {
            const initial = createHand({
              rules: pack,
              seed,
              dealer,
              invariantLevel: "production",
            }).state;

            const result = playToCompletion(initial, seed, {
              weightedReservations: true,
            });
            actionTrace = result.actionTrace;
            const { finalState, steps } = result;

            assert.equal(isHandCompleted(finalState), true);
            assert.deepEqual(validateHand(finalState, "development"), []);

            if (finalState.outcome?.type === "settled") {
              settledCount += 1;
              const contractType = finalState.contract?.type ?? "normal";
              contractCounts[contractType] =
                (contractCounts[contractType] ?? 0) + 1;
              const u = finalState.outcome.utility;
              const sum = u[0] + u[1] + u[2] + u[3];
              assert.equal(
                sum,
                0,
                `Non-zero-sum utility: ${JSON.stringify(u)}`,
              );

              const settlement = inspectSettlement(finalState);
              assert.notEqual(settlement, null);
              assert.deepEqual(settlement!.utility, u);
            } else {
              redealCount += 1;
              contractCounts.redeal = (contractCounts.redeal ?? 0) + 1;
              assert.equal(finalState.outcome?.type, "redeal");
              assert.equal(inspectSettlement(finalState), null);
            }

            // Spot-check observations on terminal state for all 4 seats
            for (const seat of SEATS) {
              const obs = observationFor(finalState, seat);
              assert.equal(obs.actor, 0);
              assert.notEqual(obs.public.outcome, null);
              assertNoPhysicalCardLeak(obs);
            }

            // Re-execute 20% of recorded hands (20 per pack, 40 total) via executeReplay
            if (i % 5 === 0) {
              const replay = recordHandReplay(initial, steps);
              const executed = executeReplay(replay, {
                expectedRuleset: pack,
                invariantLevel: "production",
              });
              assert.equal(executed.finalStateHash, hashHandState(finalState));
              replayedCount += 1;
            }
          } catch (err) {
            const detail = err instanceof Error ? err.message : String(err);
            assert.fail(
              `Certification failure [pack=${pack.id}, seed=${seed}, dealer=${dealer}, trace=${actionTrace.join(" -> ")}]: ${detail}`,
            );
          }
        }

        assert.equal(settledCount + redealCount, HANDS_PER_PACK);
        assert.ok(settledCount > 0, `Expected settled hands on ${pack.id}`);
        assert.ok(
          contractCounts.normal! > 0,
          `Expected normal 2v2 hands on ${pack.id}, got ${JSON.stringify(contractCounts)}`,
        );
        assert.ok(
          contractCounts.solo! > 0,
          `Expected solo hands on ${pack.id}, got ${JSON.stringify(contractCounts)}`,
        );
        assert.ok(
          contractCounts.hochzeit! > 0 || contractCounts.armut! > 0,
          `Expected hochzeit or armut hands on ${pack.id}, got ${JSON.stringify(contractCounts)}`,
        );
        assert.equal(replayedCount, 20);
      });
    }
  });
});
