import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { canonicalSortCards } from "../../../src/lib/doppelkopf/v3/codec";
import type { GameActionV3 } from "../../../src/lib/doppelkopf/v3/engine/contracts/actions";
import type { Seat } from "../../../src/lib/doppelkopf/v3/engine/contracts/core";
import {
  HandInvariantError,
  assertHandInvariants,
  createGameDefinition,
  createInitialHandState,
  hashHandState,
  legalActionsForHand,
  transitionHand,
  validateHandInvariants,
  type AuthoritativeHandStateV3,
  type PhaseHandlerRegistryV3,
  type PhaseHandlerV3,
} from "../../../src/lib/doppelkopf/v3/engine/kernel";
import {
  SEATS,
  createDeck,
  createPrng,
  openingSeatForDealer,
  type DealResult,
  type PhysicalCardId,
} from "../../../src/lib/doppelkopf/v3/prng";
import {
  RULESET_SPEC_SCHEMA,
  compileRulesetOrThrow,
  type CompiledRulesetV3,
  type RulesetSpecV3,
} from "../../../src/lib/doppelkopf/v3/rules";

function make48Ruleset(overrides?: Partial<RulesetSpecV3>): CompiledRulesetV3 {
  const spec: RulesetSpecV3 = {
    schema: RULESET_SPEC_SCHEMA,
    id: "turnier-48-v1",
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

function make40Ruleset(overrides?: Partial<RulesetSpecV3>): CompiledRulesetV3 {
  const spec: RulesetSpecV3 = {
    schema: RULESET_SPEC_SCHEMA,
    id: "private-40-v1",
    deckSize: 40,
    solos: {
      enabledFamilies: ["queens", "jacks", "fleischlos", "clubs"],
      reservationPrecedence: [
        "pflichtsolo",
        "lustsolo",
        "hochzeit",
        "armut",
        "throw",
      ],
      soloLeader: "soloist",
    },
    hochzeit: {
      enabled: true,
      findingRule: "first_foreign_trick",
      clarificationMaxTrick: 3,
      unresolvedFallback: "redeal",
      silentSoloEnabled: true,
    },
    armut: {
      enabled: true,
      maxTrumpsToDeclare: 3,
      exchangeCount: 3,
      mustOfferAllTrumps: true,
      noAcceptanceOutcome: "forced_normal",
    },
    trump: {
      dulleTieMode: "second_wins",
      normalTrumpSuit: "D",
    },
    promotions: {
      schweineEnabled: false,
      schweineTiming: "disabled",
      superschweineEnabled: false,
      schweineInSolo: false,
    },
    announcements: {
      enabled: true,
      reKontraMinCards: 9,
      no90MinCards: 8,
      no60MinCards: 7,
      no30MinCards: 6,
      schwarzMinCards: 5,
      hochzeitShiftRule: "by_clarification_trick",
      pflichtansageOnNo90: false,
    },
    scoring: {
      specials: {
        fuchsGefangen: true,
        doppelkopf: true,
        karlchen: false,
        karlchenGefangen: false,
      },
      specialsInSolo: false,
      againstTheOldBonus: true,
      tie120Winner: "kontra",
      soloMultiplier: 3,
    },
    redeals: {
      fiveNinesThrow: false,
      fiveKingsThrow: true,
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

function makeCustomDeal(
  deckSize: 40 | 48,
  dealer: Seat,
  hands: Record<Seat, readonly PhysicalCardId[]>,
): DealResult {
  const prng = createPrng(999, "deal");
  return {
    hands,
    dealer,
    openingSeat: openingSeatForDealer(dealer),
    deckSize,
    finalPrng: prng.snapshot(),
  };
}

function makeReservationHandler(): PhaseHandlerV3 {
  return {
    phase: "reservations",
    legalActions(state) {
      if (state.phase !== "reservations") return [];
      return [
        { actionId: "reservation_pass", action: { type: "reservation_pass" } },
        { actionId: "hochzeit", action: { type: "hochzeit" } },
      ];
    },
    apply(state, seat, action) {
      if (action.type === "throw") {
        return {
          accepted: false,
          reason: "rule_violation",
          detail: "Seat does not hold a throwable hand",
        };
      }
      if (action.type === "reservation_pass") {
        const nextSeat = ((seat + 1) % 4) as Seat;
        return {
          accepted: true,
          nextState: {
            ...state,
            activeSeat: nextSeat,
            reservations: {
              ...state.reservations,
              decisions: [...state.reservations.decisions, { seat, action }],
            },
          },
          publicEvents: [
            { type: "reservation", seat, action: "reservation_pass" },
          ],
        };
      }
      if (action.type === "hochzeit") {
        return {
          accepted: true,
          nextState: {
            ...state,
            phase: "play",
            activeSeat: state.openingSeat,
            contract: { type: "hochzeit" },
            parties: { type: "contingent", hochzeitSeat: seat },
            hochzeit: {
              ...state.hochzeit,
              hochzeitSeat: seat,
            },
            reservations: {
              ...state.reservations,
              decisions: [...state.reservations.decisions, { seat, action }],
              resolvedWinnerSeat: seat,
              resolvedKind: "hochzeit",
            },
          },
          publicEvents: [
            { type: "reservation", seat, action: "hochzeit" },
            { type: "phase_changed", phase: "play" },
          ],
          privateEvents: {
            [seat]: [{ type: "cards_received", cards: [] }],
          },
        };
      }
      return {
        accepted: false,
        reason: "rule_violation",
        detail: `Unsupported reservation action "${action.type}"`,
      };
    },
  };
}

describe("ENG3-006: Atomic Transition Kernel and Initial State", () => {
  describe("Initialization fixtures", () => {
    it("creates deterministic, canonically sorted, deeply frozen 48-card initial hand", () => {
      const rules = make48Ruleset();
      const first = createInitialHandState({ rules, seed: 42, dealer: 0 });
      const second = createInitialHandState({ rules, seed: 42, dealer: 0 });

      assert.equal(hashHandState(first.state), hashHandState(second.state));
      assert.equal(first.state.definition.engineSchema, "doko-engine-v3");
      assert.equal(first.state.definition.rulesetId, rules.id);
      assert.equal(first.state.definition.rulesetHash, rules.hash);
      assert.equal(first.state.phase, "reservations");
      assert.equal(first.state.openingSeat, 1);
      assert.equal(first.state.activeSeat, 1);
      assert.equal(first.state.step, 0);
      assert.equal(first.state.outcome, null);
      assert.equal(first.state.contract, null);
      assert.equal(first.state.currentTrick, null);
      assert.deepEqual(first.state.reservations.order, [1, 2, 3, 0]);

      // Public events contain only phase_changed
      assert.deepEqual(first.publicEvents, [
        { type: "phase_changed", phase: "reservations" },
      ]);
      assert.deepEqual(first.state.publicEventLog, first.publicEvents);

      // Private cards_dealt isolation per seat and canonical sorting
      for (const seat of SEATS) {
        assert.equal(first.state.hands[seat].length, 12);
        assert.deepEqual(
          first.state.hands[seat],
          canonicalSortCards(first.state.hands[seat]),
        );
        assert.deepEqual(
          first.state.initialHands[seat],
          first.state.hands[seat],
        );
        assert.deepEqual(first.privateEvents[seat], [
          { type: "cards_dealt", cards: first.state.hands[seat] },
        ]);
        assert.deepEqual(
          first.state.privateEventLog[seat],
          first.privateEvents[seat],
        );
      }

      // Deep immutability
      assert.throws(() => {
        (first.state as { step: number }).step = 99;
      }, TypeError);
      assert.throws(() => {
        (first.state.hands[0] as PhysicalCardId[]).push("CA#0");
      }, TypeError);
      assert.throws(() => {
        (first.state.definition as { seed: number }).seed = 123;
      }, TypeError);
      assert.throws(() => {
        (first.publicEvents as unknown[]).push({ type: "meta_pass", seat: 0 });
      }, TypeError);
      assert.throws(() => {
        (first.privateEvents[0] as unknown[]).push({
          type: "cards_given",
          cards: [],
        });
      }, TypeError);
    });

    it("creates deterministic 40-card initial hand with 10 cards per seat", () => {
      const rules = make40Ruleset();
      const result = createInitialHandState({ rules, seed: 7, dealer: 2 });

      assert.equal(result.state.openingSeat, 3);
      assert.equal(result.state.activeSeat, 3);
      assert.deepEqual(result.state.reservations.order, [3, 0, 1, 2]);
      for (const seat of SEATS) {
        assert.equal(result.state.hands[seat].length, 10);
      }

      const differentSeed = createInitialHandState({
        rules,
        seed: 8,
        dealer: 2,
      });
      assert.notEqual(
        hashHandState(result.state),
        hashHandState(differentSeed.state),
      );
    });

    it("computes baseline Re/Kontra parties when one seat holds both Club Queens", () => {
      const rules = make48Ruleset();
      const deck = createDeck(48);
      // Put both CQ#0 and CQ#1 in seat 2
      const withoutCQs = deck.filter((c) => c !== "CQ#0" && c !== "CQ#1");
      const hands: Record<Seat, readonly PhysicalCardId[]> = {
        0: withoutCQs.slice(0, 12),
        1: withoutCQs.slice(12, 24),
        2: ["CQ#0", "CQ#1", ...withoutCQs.slice(24, 34)],
        3: withoutCQs.slice(34, 46),
      };
      const dealOverride = makeCustomDeal(48, 0, hands);

      const { state } = createInitialHandState({
        rules,
        seed: 1,
        dealer: 0,
        dealOverride,
      });

      assert.deepEqual(state.parties, {
        type: "resolved",
        re: [2],
        kontra: [0, 1, 3],
      });
    });

    it("rejects invalid game definitions and malformed dealOverrides", () => {
      const rules = make48Ruleset();

      assert.throws(
        () =>
          createGameDefinition({
            rules: {
              ...rules,
              schema: "bad-schema",
            } as unknown as CompiledRulesetV3,
            seed: 1,
            dealer: 0,
          }),
        TypeError,
      );
      assert.throws(
        () => createGameDefinition({ rules, seed: 1.5, dealer: 0 }),
        RangeError,
      );
      assert.throws(
        () => createGameDefinition({ rules, seed: 1, dealer: 4 as Seat }),
        RangeError,
      );

      // Mismatched deckSize in dealOverride
      const deck40 = createDeck(40);
      const badDeckOverride = makeCustomDeal(40, 0, {
        0: deck40.slice(0, 10),
        1: deck40.slice(10, 20),
        2: deck40.slice(20, 30),
        3: deck40.slice(30, 40),
      });
      assert.throws(
        () =>
          createInitialHandState({
            rules,
            seed: 1,
            dealer: 0,
            dealOverride: badDeckOverride,
          }),
        RangeError,
      );
    });
  });

  describe("Generic rejection atomicity", () => {
    it("atomically rejects wrong_seat, wrong_phase, unknown_action, malformed_action, and rule_violation", () => {
      const rules = make48Ruleset();
      const { state } = createInitialHandState({ rules, seed: 100, dealer: 0 });
      const beforeHash = hashHandState(state);
      const registry: PhaseHandlerRegistryV3 = {
        reservations: makeReservationHandler(),
      };

      const cases: Array<{
        readonly label: string;
        readonly seat: Seat;
        readonly action: unknown;
        readonly expectedReason: string;
      }> = [
        {
          label: "wrong_seat (other valid seat)",
          seat: 0,
          action: { type: "reservation_pass" },
          expectedReason: "wrong_seat",
        },
        {
          label: "wrong_seat (out-of-range seat)",
          seat: 9 as Seat,
          action: { type: "reservation_pass" },
          expectedReason: "wrong_seat",
        },
        {
          label: "malformed_action (null)",
          seat: 1,
          action: null,
          expectedReason: "malformed_action",
        },
        {
          label: "malformed_action (array)",
          seat: 1,
          action: ["reservation_pass"],
          expectedReason: "malformed_action",
        },
        {
          label: "malformed_action (missing type)",
          seat: 1,
          action: { foo: "bar" },
          expectedReason: "malformed_action",
        },
        {
          label: "malformed_action (solo missing family)",
          seat: 1,
          action: { type: "solo", family: "" },
          expectedReason: "malformed_action",
        },
        {
          label: "malformed_action (play_card non-string card)",
          seat: 1,
          action: { type: "play_card", card: 42 },
          expectedReason: "malformed_action",
        },
        {
          label: "malformed_action (announce invalid level)",
          seat: 1,
          action: { type: "announce", announcement: "no_45" },
          expectedReason: "malformed_action",
        },
        {
          label: "malformed_action (poverty_offer non-array cards)",
          seat: 1,
          action: { type: "poverty_offer", cards: "CA#0" },
          expectedReason: "malformed_action",
        },
        {
          label: "malformed_action (unknown extra undefined key)",
          seat: 1,
          action: { type: "reservation_pass", extra: undefined },
          expectedReason: "malformed_action",
        },
        {
          label: "malformed_action (unknown extra key on payload action)",
          seat: 1,
          action: { type: "solo", family: "clubs", unexpected: true },
          expectedReason: "malformed_action",
        },
        {
          label: "malformed_action (symbol key on action)",
          seat: 1,
          action: { type: "reservation_pass", [Symbol("extra")]: 1 },
          expectedReason: "malformed_action",
        },
        {
          label: "unknown_action",
          seat: 1,
          action: { type: "teleport_cards" },
          expectedReason: "unknown_action",
        },
        {
          label: "wrong_phase (play_card during reservations)",
          seat: 1,
          action: { type: "play_card", card: "CA#0" },
          expectedReason: "wrong_phase",
        },
        {
          label: "rule_violation (handler rejects throw)",
          seat: 1,
          action: { type: "throw" },
          expectedReason: "rule_violation",
        },
      ];

      for (const c of cases) {
        const result = transitionHand(state, c.seat, c.action, registry);
        assert.equal(
          result.accepted,
          false,
          `Expected rejection for ${c.label}`,
        );
        if (!result.accepted) {
          assert.equal(
            result.reason,
            c.expectedReason,
            `Unexpected reason for ${c.label}`,
          );
        }
        assert.equal(
          result.state,
          state,
          `State reference changed for ${c.label}`,
        );
        assert.equal(
          hashHandState(result.state),
          beforeHash,
          `State hash mutated for ${c.label}`,
        );
      }

      // Unregistered phase handler rejects with wrong_phase
      const emptyRegistry: PhaseHandlerRegistryV3 = {};
      const missingHandlerResult = transitionHand(
        state,
        1,
        { type: "reservation_pass" },
        emptyRegistry,
      );
      assert.equal(missingHandlerResult.accepted, false);
      if (!missingHandlerResult.accepted) {
        assert.equal(missingHandlerResult.reason, "wrong_phase");
      }
      assert.equal(hashHandState(missingHandlerResult.state), beforeHash);

      // Completed hand rejects with wrong_phase
      const completedState: AuthoritativeHandStateV3 = {
        ...state,
        phase: "completed",
        activeSeat: null,
        outcome: {
          type: "redeal",
          reason: "throw",
          initiatorSeat: 1,
        },
      };
      const completedHash = hashHandState(completedState);
      const completedResult = transitionHand(
        completedState,
        1,
        { type: "reservation_pass" },
        registry,
      );
      assert.equal(completedResult.accepted, false);
      if (!completedResult.accepted) {
        assert.equal(completedResult.reason, "wrong_phase");
      }
      assert.equal(hashHandState(completedResult.state), completedHash);
    });
  });

  describe("Branch isolation and kernel bookkeeping", () => {
    it("isolates two accepted branches from the same parent without mutating parent or sibling", () => {
      const rules = make48Ruleset();
      const { state: parent } = createInitialHandState({
        rules,
        seed: 55,
        dealer: 0,
      });
      const parentHashBefore = hashHandState(parent);
      const registry: PhaseHandlerRegistryV3 = {
        reservations: makeReservationHandler(),
      };

      const branchA = transitionHand(
        parent,
        1,
        { type: "reservation_pass" },
        registry,
      );
      const branchB = transitionHand(parent, 1, { type: "hochzeit" }, registry);

      assert.equal(branchA.accepted, true);
      assert.equal(branchB.accepted, true);
      if (!branchA.accepted || !branchB.accepted) {
        return;
      }

      // Parent untouched
      assert.equal(hashHandState(parent), parentHashBefore);
      assert.equal(parent.step, 0);
      assert.equal(parent.phase, "reservations");
      assert.equal(parent.publicEventLog.length, 1);

      // Branches diverged cleanly
      const hashA = hashHandState(branchA.state);
      const hashB = hashHandState(branchB.state);
      assert.notEqual(hashA, parentHashBefore);
      assert.notEqual(hashB, parentHashBefore);
      assert.notEqual(hashA, hashB);

      // Kernel incremented step and appended event logs
      assert.equal(branchA.state.step, 1);
      assert.equal(branchA.state.activeSeat, 2);
      assert.equal(branchA.state.publicEventLog.length, 2);
      assert.deepEqual(branchA.publicEvents, [
        { type: "reservation", seat: 1, action: "reservation_pass" },
      ]);
      assert.deepEqual(branchA.privateEvents, {});

      assert.equal(branchB.state.step, 1);
      assert.equal(branchB.state.phase, "play");
      assert.deepEqual(branchB.state.parties, {
        type: "contingent",
        hochzeitSeat: 1,
      });
      assert.equal(branchB.state.publicEventLog.length, 3);
      assert.equal(branchB.state.privateEventLog[1].length, 2);
      assert.equal(branchB.state.privateEventLog[0].length, 1);

      // Branches are frozen
      assert.throws(() => {
        (branchA.state as { step: number }).step = 5;
      }, TypeError);
      assert.throws(() => {
        (branchB.state.publicEventLog as unknown[]).push({
          type: "meta_pass",
          seat: 1,
        });
      }, TypeError);
    });

    it("exposes legalActionsForHand for active phases and empty array for completed or unregistered phases", () => {
      const rules = make48Ruleset();
      const { state } = createInitialHandState({ rules, seed: 12, dealer: 0 });
      const registry: PhaseHandlerRegistryV3 = {
        reservations: makeReservationHandler(),
      };

      const actions = legalActionsForHand(state, registry);
      assert.equal(actions.length, 2);
      assert.deepEqual(legalActionsForHand(state, {}), []);

      const completed: AuthoritativeHandStateV3 = {
        ...state,
        phase: "completed",
        activeSeat: null,
        outcome: { type: "redeal", reason: "throw", initiatorSeat: 1 },
      };
      assert.deepEqual(legalActionsForHand(completed, registry), []);
    });

    it("shallow-freezes production transitions with identical canonical state hash to development", () => {
      const rules = make48Ruleset();
      const { state } = createInitialHandState({ rules, seed: 56, dealer: 0 });
      const registry: PhaseHandlerRegistryV3 = {
        reservations: makeReservationHandler(),
      };

      const devResult = transitionHand(
        state,
        1,
        { type: "hochzeit" },
        registry,
        { invariantLevel: "development" },
      );
      const prodResult = transitionHand(
        state,
        1,
        { type: "hochzeit" },
        registry,
        { invariantLevel: "production" },
      );

      assert.equal(devResult.accepted, true);
      assert.equal(prodResult.accepted, true);
      if (!devResult.accepted || !prodResult.accepted) {
        return;
      }

      assert.equal(
        hashHandState(prodResult.state),
        hashHandState(devResult.state),
      );
      assert.equal(Object.isFrozen(prodResult), true);
      assert.equal(Object.isFrozen(prodResult.state), true);
      assert.equal(Object.isFrozen(prodResult.publicEvents), true);
      assert.equal(Object.isFrozen(prodResult.privateEvents), true);
      assert.throws(() => {
        (prodResult.state as { step: number }).step = 99;
      }, TypeError);
    });
  });

  describe("Bound-rules enforcement", () => {
    it("throws HandInvariantError when a faulty handler swaps definition.rules or rulesetHash", () => {
      const rulesA = make48Ruleset({ id: "rules-a-v1" });
      const rulesB = make48Ruleset({
        id: "rules-b-v1",
        scoring: {
          ...rulesA.spec.scoring,
          tie120Winner: "kontra",
        },
      });
      const { state } = createInitialHandState({
        rules: rulesA,
        seed: 77,
        dealer: 0,
      });

      const swapRulesHandler: PhaseHandlerV3 = {
        phase: "reservations",
        legalActions: () => [],
        apply: (s) => ({
          accepted: true,
          nextState: {
            ...s,
            definition: {
              ...s.definition,
              rulesetId: rulesB.id,
              rulesetHash: rulesB.hash,
              rules: rulesB,
            },
          },
          publicEvents: [],
        }),
      };

      assert.throws(
        () =>
          transitionHand(
            state,
            1,
            { type: "reservation_pass" },
            { reservations: swapRulesHandler },
          ),
        (err: unknown) => {
          assert.ok(err instanceof HandInvariantError);
          const codes = err.violations.map((v) => v.code);
          assert.ok(codes.includes("ruleset_id_mutated"));
          assert.ok(codes.includes("ruleset_hash_mutated"));
          assert.ok(codes.includes("compiled_rules_mutated"));
          return true;
        },
      );

      // Even tampering with only rulesetHash is caught in production mode
      const tamperHashHandler: PhaseHandlerV3 = {
        phase: "reservations",
        legalActions: () => [],
        apply: (s) => ({
          accepted: true,
          nextState: {
            ...s,
            definition: {
              ...s.definition,
              rulesetHash: "sha256:tampered",
            },
          },
          publicEvents: [],
        }),
      };

      assert.throws(
        () =>
          transitionHand(
            state,
            1,
            { type: "reservation_pass" },
            { reservations: tamperHashHandler },
            { invariantLevel: "production" },
          ),
        (err: unknown) => {
          assert.ok(err instanceof HandInvariantError);
          assert.ok(
            err.violations.some((v) => v.code === "ruleset_hash_mutated"),
          );
          return true;
        },
      );
    });
  });

  describe("Faulty test handler invariant diagnostics", () => {
    function makeFaultyHandler(
      mutate: (state: AuthoritativeHandStateV3) => AuthoritativeHandStateV3,
    ): PhaseHandlerRegistryV3 {
      return {
        reservations: {
          phase: "reservations",
          legalActions: () => [],
          apply: (s, _seat, _action: GameActionV3) => ({
            accepted: true,
            nextState: mutate(s),
            publicEvents: [],
          }),
        },
      };
    }

    it("detects duplicate physical card in development mode", () => {
      const rules = make48Ruleset();
      const { state } = createInitialHandState({ rules, seed: 10, dealer: 0 });
      // Replace seat 0's first card with seat 1's first card (total stays 48, but 1 duplicate + 1 missing)
      const duplicateCard = state.hands[1][0]!;
      const registry = makeFaultyHandler((s) => ({
        ...s,
        hands: {
          ...s.hands,
          0: [duplicateCard, ...s.hands[0].slice(1)],
        },
      }));

      assert.throws(
        () =>
          transitionHand(state, 1, { type: "reservation_pass" }, registry, {
            invariantLevel: "development",
          }),
        (err: unknown) => {
          assert.ok(err instanceof HandInvariantError);
          const codes = err.violations.map((v) => v.code);
          assert.ok(codes.includes("active_cards_duplicate_cards"));
          assert.ok(codes.includes("active_cards_missing_cards"));
          return true;
        },
      );
    });

    it("detects missing card in both production and development modes", () => {
      const rules = make48Ruleset();
      const { state } = createInitialHandState({ rules, seed: 11, dealer: 0 });
      const registry = makeFaultyHandler((s) => ({
        ...s,
        hands: {
          ...s.hands,
          1: s.hands[1].slice(1),
        },
      }));

      assert.throws(
        () =>
          transitionHand(state, 1, { type: "reservation_pass" }, registry, {
            invariantLevel: "production",
          }),
        (err: unknown) => {
          assert.ok(err instanceof HandInvariantError);
          assert.ok(
            err.violations.some((v) => v.code === "card_conservation_count"),
          );
          return true;
        },
      );

      assert.throws(
        () =>
          transitionHand(state, 1, { type: "reservation_pass" }, registry, {
            invariantLevel: "development",
          }),
        (err: unknown) => {
          assert.ok(err instanceof HandInvariantError);
          const codes = err.violations.map((v) => v.code);
          assert.ok(codes.includes("card_conservation_count"));
          assert.ok(codes.includes("active_cards_missing_cards"));
          return true;
        },
      );
    });

    it("detects non-zero-sum settlement utility in development mode", () => {
      const rules = make48Ruleset();
      const { state } = createInitialHandState({ rules, seed: 12, dealer: 0 });
      const nonZeroSumUtility = { 0: 3, 1: 3, 2: -1, 3: -1 } as const;
      const registry = makeFaultyHandler((s) => ({
        ...s,
        phase: "completed",
        activeSeat: null,
        outcome: {
          type: "settled",
          utility: nonZeroSumUtility,
          summary: {
            winner: "re",
            reEyes: 140,
            kontraEyes: 100,
            reTrickCount: 7,
            kontraTrickCount: 5,
            rePoints: 2,
            kontraPoints: 0,
            netValue: 2,
            isSolo: false,
            components: [],
            utility: nonZeroSumUtility,
          },
        },
      }));

      assert.throws(
        () =>
          transitionHand(state, 1, { type: "reservation_pass" }, registry, {
            invariantLevel: "development",
          }),
        (err: unknown) => {
          assert.ok(err instanceof HandInvariantError);
          assert.ok(
            err.violations.some((v) => v.code === "non_zero_sum_utility"),
          );
          return true;
        },
      );
    });

    it("detects completed state with non-null activeSeat and active state with null activeSeat", () => {
      const rules = make48Ruleset();
      const { state } = createInitialHandState({ rules, seed: 13, dealer: 0 });

      const completedWithActiveSeat = makeFaultyHandler((s) => ({
        ...s,
        phase: "completed",
        activeSeat: 1,
        outcome: {
          type: "redeal",
          reason: "throw",
          initiatorSeat: 1,
        },
      }));

      assert.throws(
        () =>
          transitionHand(
            state,
            1,
            { type: "reservation_pass" },
            completedWithActiveSeat,
            { invariantLevel: "production" },
          ),
        (err: unknown) => {
          assert.ok(err instanceof HandInvariantError);
          assert.ok(
            err.violations.some((v) => v.code === "completed_active_seat"),
          );
          return true;
        },
      );

      const activeWithNullSeat = makeFaultyHandler((s) => ({
        ...s,
        phase: "play",
        activeSeat: null,
      }));

      assert.throws(
        () =>
          transitionHand(
            state,
            1,
            { type: "reservation_pass" },
            activeWithNullSeat,
            { invariantLevel: "production" },
          ),
        (err: unknown) => {
          assert.ok(err instanceof HandInvariantError);
          assert.ok(
            err.violations.some((v) => v.code === "active_invalid_seat"),
          );
          return true;
        },
      );
    });

    it("accounts for in-flight poverty offered cards during awaiting_acceptance", () => {
      const rules = make48Ruleset();
      const { state } = createInitialHandState({ rules, seed: 14, dealer: 0 });
      const offered = state.hands[1].slice(0, 3);
      const remaining = state.hands[1].slice(3);

      const inFlightState: AuthoritativeHandStateV3 = {
        ...state,
        phase: "poverty_acceptance",
        activeSeat: 2,
        hands: {
          ...state.hands,
          1: remaining,
        },
        poverty: {
          ...state.poverty,
          armutSeat: 1,
          candidateOrder: [2, 3, 0],
          offeredCards: offered,
          trumpCountOffered: 2,
          exchangeStage: "awaiting_acceptance",
        },
      };

      assert.deepEqual(
        validateHandInvariants(inFlightState, "development"),
        [],
      );
      assert.doesNotThrow(() =>
        assertHandInvariants(inFlightState, "production"),
      );
    });
  });
});
