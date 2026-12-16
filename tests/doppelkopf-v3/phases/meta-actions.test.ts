import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type {
  ContractKindV3,
  TrickPlayV3,
  TrickStateV3,
} from "../../../src/lib/doppelkopf/v3/cards";
import type {
  GameActionV3,
  LegalActionV3,
  MetaAction,
  PartyState,
  Seat,
} from "../../../src/lib/doppelkopf/v3/engine/contracts";
import {
  createInitialHandState,
  hashHandState,
  legalActionsForHand,
  transitionHand,
  type AnnouncementRecordV3,
  type AuthoritativeHandStateV3,
  type HochzeitStateV3,
  type PhaseHandlerRegistryV3,
  type PhaseHandlerV3,
  type PromotionsStateV3,
} from "../../../src/lib/doppelkopf/v3/engine/kernel";
import {
  effectiveAnnouncementMinCards,
  hasAvailableMetaActions,
  legalMetaActionsForSeat,
  applyMetaAction,
} from "../../../src/lib/doppelkopf/v3/phases/meta-actions";
import {
  SEATS,
  createDeck,
  type PhysicalCardId,
} from "../../../src/lib/doppelkopf/v3/prng";
import {
  RULESET_SPEC_SCHEMA,
  compileRulesetOrThrow,
  deepFreeze,
  type CompiledRulesetV3,
  type RulesetSpecV3,
  type SoloFamilyV3,
} from "../../../src/lib/doppelkopf/v3/rules";

function isMetaAction(action: GameActionV3): action is MetaAction {
  return (
    action.type === "meta_pass" ||
    action.type === "announce" ||
    action.type === "declare_schweine" ||
    action.type === "declare_superschweine"
  );
}

const testPlayMetaHandler: PhaseHandlerV3 = {
  phase: "play",
  legalActions(state: AuthoritativeHandStateV3): readonly LegalActionV3[] {
    if (state.activeSeat === null) {
      return Object.freeze([]);
    }
    return legalMetaActionsForSeat(state, state.activeSeat);
  },
  apply(state, seat, action) {
    if (!isMetaAction(action)) {
      return {
        accepted: false,
        reason: "rule_violation",
        detail: `Test play wrapper only handles meta actions, got "${action.type}"`,
      };
    }
    return applyMetaAction(state, seat, action);
  },
};

const TEST_REGISTRY: PhaseHandlerRegistryV3 = {
  play: testPlayMetaHandler,
};

function make48Ruleset(overrides?: {
  announcements?: Partial<RulesetSpecV3["announcements"]>;
  promotions?: Partial<RulesetSpecV3["promotions"]>;
}): CompiledRulesetV3 {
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
      ...overrides?.promotions,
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
      ...overrides?.announcements,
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
  };
  return compileRulesetOrThrow(spec);
}

function make40Ruleset(overrides?: {
  announcements?: Partial<RulesetSpecV3["announcements"]>;
  promotions?: Partial<RulesetSpecV3["promotions"]>;
}): CompiledRulesetV3 {
  const spec: RulesetSpecV3 = {
    schema: RULESET_SPEC_SCHEMA,
    id: "private-40-v1",
    deckSize: 40,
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
      schweineEnabled: true,
      schweineTiming: "on_first_play",
      superschweineEnabled: false,
      schweineInSolo: false,
      ...overrides?.promotions,
    },
    announcements: {
      enabled: true,
      reKontraMinCards: 9,
      no90MinCards: 8,
      no60MinCards: 7,
      no30MinCards: 6,
      schwarzMinCards: 5,
      hochzeitShiftRule: "by_clarification_trick",
      pflichtansageOnNo90: true,
      ...overrides?.announcements,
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
      tie120Winner: "kontra",
      soloMultiplier: 3,
    },
    redeals: {
      fiveNinesThrow: false,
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

interface BuildPlayStateOptions {
  readonly rules?: CompiledRulesetV3;
  readonly activeSeat?: Seat;
  readonly contract?: ContractKindV3;
  readonly parties?: PartyState;
  readonly hochzeit?: Partial<HochzeitStateV3>;
  readonly promotions?: Partial<PromotionsStateV3>;
  readonly completedTricksCount?: number;
  readonly currentTrickPlaysCount?: number;
  readonly forceSeatCards?: Partial<Record<Seat, readonly PhysicalCardId[]>>;
  readonly reAnnouncements?: readonly AnnouncementRecordV3[];
  readonly kontraAnnouncements?: readonly AnnouncementRecordV3[];
  readonly passedMetaSeats?: readonly Seat[];
}

/**
 * Builds a valid, invariant-clean play-phase hand state with exact deck conservation.
 * Cards listed in `forceSeatCards` are kept in those seats' remaining hands so tests
 * can deterministically test Schweine / Superschweine and exact hand-length boundaries.
 */
function buildPlayState(
  options: BuildPlayStateOptions = {},
): AuthoritativeHandStateV3 {
  const rules = options.rules ?? make48Ruleset();
  const initial = createInitialHandState({
    rules,
    seed: 12345,
    dealer: 0,
  }).state;

  const deck = [...createDeck(rules.spec.deckSize)];
  const cardsPerSeat = rules.derived.cardsPerSeat;
  const completedTricksCount = options.completedTricksCount ?? 0;
  const currentTrickPlaysCount = options.currentTrickPlaysCount ?? 0;

  // Assign forced cards first, then fill each seat's initial hand to `cardsPerSeat`.
  const assigned = new Set<PhysicalCardId>();
  const seatInitial: Record<Seat, PhysicalCardId[]> = {
    0: [],
    1: [],
    2: [],
    3: [],
  };

  if (options.forceSeatCards) {
    for (const seat of SEATS) {
      const forced: readonly PhysicalCardId[] | undefined =
        options.forceSeatCards[seat];
      if (forced !== undefined) {
        for (let i = 0; i < forced.length; i += 1) {
          const card: PhysicalCardId = forced[i]!;
          if (assigned.has(card)) {
            throw new Error(`Duplicate forced card ${card} in test setup`);
          }
          assigned.add(card);
          seatInitial[seat].push(card);
        }
      }
    }
  }

  const remainingDeck = deck.filter((c) => !assigned.has(c));
  let cursor = 0;
  for (const seat of SEATS) {
    while (seatInitial[seat].length < cardsPerSeat) {
      const next = remainingDeck[cursor++];
      assert.ok(next !== undefined, "Ran out of deck cards in test setup");
      seatInitial[seat].push(next);
    }
  }

  // Keep forced cards at the front of each seat's hand; pop played cards from the end.
  const seatHands: Record<Seat, PhysicalCardId[]> = {
    0: [...seatInitial[0]],
    1: [...seatInitial[1]],
    2: [...seatInitial[2]],
    3: [...seatInitial[3]],
  };

  const tricks: TrickStateV3[] = [];
  for (let t = 0; t < completedTricksCount; t += 1) {
    const plays: TrickPlayV3[] = SEATS.map((seat) => {
      const card = seatHands[seat].pop();
      assert.ok(card !== undefined, `Seat ${seat} ran out of cards`);
      return { seat, card };
    });
    tricks.push({
      trickIndex: t,
      leader: 0,
      plays,
      winner: 0,
      points: 10,
    });
  }

  let currentTrick: TrickStateV3 | null = null;
  if (currentTrickPlaysCount > 0) {
    const plays: TrickPlayV3[] = [];
    for (let p = 0; p < currentTrickPlaysCount; p += 1) {
      const seat = p as Seat;
      const card = seatHands[seat].pop();
      assert.ok(card !== undefined, `Seat ${seat} ran out of cards`);
      plays.push({ seat, card });
    }
    currentTrick = {
      trickIndex: completedTricksCount,
      leader: 0,
      plays,
      winner: null,
      points: 0,
    };
  }

  const parties: PartyState = options.parties ?? {
    type: "resolved",
    re: [0, 2],
    kontra: [1, 3],
  };

  const nextState: AuthoritativeHandStateV3 = {
    ...initial,
    phase: "play",
    activeSeat: options.activeSeat ?? ((currentTrickPlaysCount % 4) as Seat),
    contract: options.contract ?? { type: "normal" },
    parties,
    initialHands: seatInitial,
    hands: seatHands,
    tricks,
    currentTrick,
    hochzeit: {
      ...initial.hochzeit,
      ...options.hochzeit,
    },
    promotions: {
      ...initial.promotions,
      ...options.promotions,
    },
    announcements: {
      re: options.reAnnouncements ?? [],
      kontra: options.kontraAnnouncements ?? [],
      passedMetaSeats: options.passedMetaSeats ?? [],
    },
  };

  return deepFreeze(nextState);
}

describe("ENG3-010: Announcements and Trump Promotions (meta-actions)", () => {
  describe("48-card and 40-card announcement timing boundaries", () => {
    it("enforces exact minCards vs minCards - 1 boundaries on a 48-card deck", () => {
      const rules = make48Ruleset({
        promotions: {
          schweineEnabled: false,
          schweineTiming: "disabled",
          superschweineEnabled: false,
          schweineInSolo: false,
        },
        announcements: { pflichtansageOnNo90: false },
      });

      // 11 cards left (1 trick completed): Re allowed (min 11)
      const state11 = buildPlayState({
        rules,
        activeSeat: 0,
        completedTricksCount: 1,
      });
      assert.equal(state11.hands[0].length, 11);
      assert.equal(effectiveAnnouncementMinCards(state11, "re"), 11);
      const resReOk = transitionHand(
        state11,
        0,
        { type: "announce", announcement: "re" },
        TEST_REGISTRY,
      );
      assert.equal(resReOk.accepted, true);

      // 10 cards left (2 tricks completed): Re rejected (10 < 11)
      const state10 = buildPlayState({
        rules,
        activeSeat: 0,
        completedTricksCount: 2,
      });
      assert.equal(state10.hands[0].length, 10);
      const beforeHash = hashHandState(state10);
      const resReLate = transitionHand(
        state10,
        0,
        { type: "announce", announcement: "re" },
        TEST_REGISTRY,
      );
      assert.equal(resReLate.accepted, false);
      if (!resReLate.accepted) {
        assert.equal(resReLate.reason, "rule_violation");
      }
      assert.equal(hashHandState(resReLate.state), beforeHash);

      // Test remaining chain boundaries: no_90 (10), no_60 (9), no_30 (8), schwarz (7)
      const boundaryCases: Array<{
        level: "no_90" | "no_60" | "no_30" | "schwarz";
        prior: readonly AnnouncementRecordV3[];
        minCards: number;
      }> = [
        {
          level: "no_90",
          prior: [{ seat: 0, level: "re", trickIndex: 0, cardsRemaining: 12 }],
          minCards: 10,
        },
        {
          level: "no_60",
          prior: [
            { seat: 0, level: "re", trickIndex: 0, cardsRemaining: 12 },
            { seat: 0, level: "no_90", trickIndex: 1, cardsRemaining: 11 },
          ],
          minCards: 9,
        },
        {
          level: "no_30",
          prior: [
            { seat: 0, level: "re", trickIndex: 0, cardsRemaining: 12 },
            { seat: 0, level: "no_90", trickIndex: 1, cardsRemaining: 11 },
            { seat: 0, level: "no_60", trickIndex: 2, cardsRemaining: 10 },
          ],
          minCards: 8,
        },
        {
          level: "schwarz",
          prior: [
            { seat: 0, level: "re", trickIndex: 0, cardsRemaining: 12 },
            { seat: 0, level: "no_90", trickIndex: 1, cardsRemaining: 11 },
            { seat: 0, level: "no_60", trickIndex: 2, cardsRemaining: 10 },
            { seat: 0, level: "no_30", trickIndex: 3, cardsRemaining: 9 },
          ],
          minCards: 7,
        },
      ];

      for (const tc of boundaryCases) {
        const atExact = buildPlayState({
          rules,
          activeSeat: 0,
          completedTricksCount: 12 - tc.minCards,
          reAnnouncements: tc.prior,
        });
        assert.equal(atExact.hands[0].length, tc.minCards);
        const exactRes = transitionHand(
          atExact,
          0,
          { type: "announce", announcement: tc.level },
          TEST_REGISTRY,
        );
        assert.equal(
          exactRes.accepted,
          true,
          `Expected ${tc.level} accepted at ${tc.minCards} cards`,
        );

        const belowMin = buildPlayState({
          rules,
          activeSeat: 0,
          completedTricksCount: 12 - (tc.minCards - 1),
          reAnnouncements: tc.prior,
        });
        assert.equal(belowMin.hands[0].length, tc.minCards - 1);
        const lateRes = transitionHand(
          belowMin,
          0,
          { type: "announce", announcement: tc.level },
          TEST_REGISTRY,
        );
        assert.equal(
          lateRes.accepted,
          false,
          `Expected ${tc.level} rejected at ${tc.minCards - 1} cards`,
        );
        if (!lateRes.accepted) {
          assert.equal(lateRes.reason, "rule_violation");
        }
      }
    });

    it("enforces exact minCards vs minCards - 1 boundaries on a 40-card deck", () => {
      const rules = make40Ruleset({
        promotions: {
          schweineEnabled: false,
          schweineTiming: "disabled",
          superschweineEnabled: false,
          schweineInSolo: false,
        },
      });

      // 40-card deck: 10 cards/seat, reKontraMinCards = 9, schwarzMinCards = 5
      const state9 = buildPlayState({
        rules,
        activeSeat: 1,
        completedTricksCount: 1,
      });
      assert.equal(state9.hands[1].length, 9);
      const okKontra = transitionHand(
        state9,
        1,
        { type: "announce", announcement: "kontra" },
        TEST_REGISTRY,
      );
      assert.equal(okKontra.accepted, true);

      const state8 = buildPlayState({
        rules,
        activeSeat: 1,
        completedTricksCount: 2,
      });
      assert.equal(state8.hands[1].length, 8);
      const lateKontra = transitionHand(
        state8,
        1,
        { type: "announce", announcement: "kontra" },
        TEST_REGISTRY,
      );
      assert.equal(lateKontra.accepted, false);
      if (!lateKontra.accepted) {
        assert.equal(lateKontra.reason, "rule_violation");
      }

      // Schwarz at 5 cards vs 4 cards
      const priorKontra: AnnouncementRecordV3[] = [
        { seat: 1, level: "kontra", trickIndex: 0, cardsRemaining: 10 },
        { seat: 1, level: "no_90", trickIndex: 1, cardsRemaining: 9 },
        { seat: 1, level: "no_60", trickIndex: 2, cardsRemaining: 8 },
        { seat: 1, level: "no_30", trickIndex: 3, cardsRemaining: 7 },
      ];
      const state5 = buildPlayState({
        rules,
        activeSeat: 1,
        completedTricksCount: 5,
        kontraAnnouncements: priorKontra,
      });
      assert.equal(state5.hands[1].length, 5);
      const okSchwarz = transitionHand(
        state5,
        1,
        { type: "announce", announcement: "schwarz" },
        TEST_REGISTRY,
      );
      assert.equal(okSchwarz.accepted, true);

      const state4 = buildPlayState({
        rules,
        activeSeat: 1,
        completedTricksCount: 6,
        kontraAnnouncements: priorKontra,
      });
      assert.equal(state4.hands[1].length, 4);
      const lateSchwarz = transitionHand(
        state4,
        1,
        { type: "announce", announcement: "schwarz" },
        TEST_REGISTRY,
      );
      assert.equal(lateSchwarz.accepted, false);
    });
  });

  describe("Announcement chains, pflichtansageOnNo90, and both parties", () => {
    it("supports full sequential chain re -> no_90 -> no_60 -> no_30 -> schwarz without advancing activeSeat", () => {
      const rules = make48Ruleset({
        promotions: {
          schweineEnabled: false,
          schweineTiming: "disabled",
          superschweineEnabled: false,
          schweineInSolo: false,
        },
        announcements: { pflichtansageOnNo90: false },
      });

      let state = buildPlayState({ rules, activeSeat: 0 });
      const chain = ["re", "no_90", "no_60", "no_30", "schwarz"] as const;

      for (const level of chain) {
        const legal = legalActionsForHand(state, TEST_REGISTRY);
        assert.deepEqual(
          legal.map((a) => a.actionId),
          [`meta:announce:${level}`, "meta:pass"],
        );

        const res = transitionHand(
          state,
          0,
          { type: "announce", announcement: level },
          TEST_REGISTRY,
        );
        assert.equal(res.accepted, true);
        if (!res.accepted) return;

        assert.equal(res.state.activeSeat, 0);
        assert.deepEqual(res.publicEvents, [
          { type: "announcement", seat: 0, announcement: level },
        ]);
        state = res.state;
      }

      assert.deepEqual(
        state.announcements.re.map((r) => r.level),
        ["re", "no_90", "no_60", "no_30", "schwarz"],
      );
      // No further meta actions remain -> no meta_pass spam!
      assert.deepEqual(legalActionsForHand(state, TEST_REGISTRY), []);
      assert.equal(hasAvailableMetaActions(state, 0), false);
    });

    it("rejects skipped chain levels (e.g. no_60 before no_90)", () => {
      const rules = make48Ruleset({
        announcements: { pflichtansageOnNo90: false },
      });
      const state = buildPlayState({ rules, activeSeat: 0 });
      const beforeHash = hashHandState(state);

      for (const skipped of ["no_90", "no_60", "no_30", "schwarz"] as const) {
        const res = transitionHand(
          state,
          0,
          { type: "announce", announcement: skipped },
          TEST_REGISTRY,
        );
        assert.equal(res.accepted, false);
        if (!res.accepted) {
          assert.equal(res.reason, "rule_violation");
        }
        assert.equal(hashHandState(res.state), beforeHash);
      }
    });

    it("implies re/kontra record when pflichtansageOnNo90 is enabled", () => {
      const rules = make48Ruleset({
        promotions: {
          schweineEnabled: false,
          schweineTiming: "disabled",
          superschweineEnabled: false,
          schweineInSolo: false,
        },
        announcements: { pflichtansageOnNo90: true },
      });

      // Seat 0 has 10 cards: re (min 11) is closed, but no_90 (min 10) is open via pflichtansageOnNo90!
      const state = buildPlayState({
        rules,
        activeSeat: 0,
        completedTricksCount: 2,
      });
      assert.equal(state.hands[0].length, 10);

      const legal = legalActionsForHand(state, TEST_REGISTRY);
      assert.deepEqual(
        legal.map((a) => a.actionId),
        ["meta:announce:no_90", "meta:pass"],
      );

      const res = transitionHand(
        state,
        0,
        { type: "announce", announcement: "no_90" },
        TEST_REGISTRY,
      );
      assert.equal(res.accepted, true);
      if (!res.accepted) return;

      assert.deepEqual(
        res.state.announcements.re.map((r) => ({
          seat: r.seat,
          level: r.level,
          trickIndex: r.trickIndex,
          cardsRemaining: r.cardsRemaining,
        })),
        [
          { seat: 0, level: "re", trickIndex: 2, cardsRemaining: 10 },
          { seat: 0, level: "no_90", trickIndex: 2, cardsRemaining: 10 },
        ],
      );
      assert.deepEqual(res.publicEvents, [
        { type: "announcement", seat: 0, announcement: "no_90" },
      ]);

      // Subsequent re announcement is rejected because re was implied & recorded
      const dupRe = transitionHand(
        res.state,
        0,
        { type: "announce", announcement: "re" },
        TEST_REGISTRY,
      );
      assert.equal(dupRe.accepted, false);
    });

    it("allows both Re and Kontra parties to announce independently", () => {
      const rules = make48Ruleset({
        promotions: {
          schweineEnabled: false,
          schweineTiming: "disabled",
          superschweineEnabled: false,
          schweineInSolo: false,
        },
      });

      const s0 = buildPlayState({ rules, activeSeat: 0 });
      const r0 = transitionHand(
        s0,
        0,
        { type: "announce", announcement: "re" },
        TEST_REGISTRY,
      );
      assert.equal(r0.accepted, true);
      if (!r0.accepted) return;

      const s1 = deepFreeze({ ...r0.state, activeSeat: 1 as Seat });
      const r1 = transitionHand(
        s1,
        1,
        { type: "announce", announcement: "kontra" },
        TEST_REGISTRY,
      );
      assert.equal(r1.accepted, true);
      if (!r1.accepted) return;

      assert.equal(r1.state.announcements.re.length, 1);
      assert.equal(r1.state.announcements.kontra.length, 1);
      assert.equal(r1.state.announcements.re[0]!.seat, 0);
      assert.equal(r1.state.announcements.kontra[0]!.seat, 1);
    });
  });

  describe("Hochzeit clarification and announcement window shift", () => {
    it("blocks all announcements while Hochzeit parties are contingent/unresolved", () => {
      const rules = make48Ruleset({
        promotions: {
          schweineEnabled: false,
          schweineTiming: "disabled",
          superschweineEnabled: false,
          schweineInSolo: false,
        },
      });

      const state = buildPlayState({
        rules,
        activeSeat: 0,
        contract: { type: "hochzeit" },
        parties: { type: "contingent", hochzeitSeat: 0 },
        hochzeit: {
          hochzeitSeat: 0,
          clarified: false,
          clarificationTrickIndex: null,
          partnerSeat: null,
          silentSolo: false,
        },
      });

      assert.deepEqual(legalActionsForHand(state, TEST_REGISTRY), []);
      assert.equal(hasAvailableMetaActions(state, 0), false);

      const res = transitionHand(
        state,
        0,
        { type: "announce", announcement: "re" },
        TEST_REGISTRY,
      );
      assert.equal(res.accepted, false);
      if (!res.accepted) {
        assert.equal(res.reason, "rule_violation");
      }
    });

    it("shifts announcement windows by clarificationTrickIndex + 1 under by_clarification_trick", () => {
      const rules = make48Ruleset({
        promotions: {
          schweineEnabled: false,
          schweineTiming: "disabled",
          superschweineEnabled: false,
          schweineInSolo: false,
        },
        announcements: {
          hochzeitShiftRule: "by_clarification_trick",
          pflichtansageOnNo90: false,
        },
      });

      // Clarified on trickIndex = 2 => shift = 3.
      // Base reKontraMinCards = 11 => effective = 8.
      // With 4 completed tricks, seat 0 has 8 cards left => Re allowed!
      const stateAt8 = buildPlayState({
        rules,
        activeSeat: 0,
        contract: { type: "hochzeit" },
        parties: { type: "resolved", re: [0, 1], kontra: [2, 3] },
        completedTricksCount: 4,
        hochzeit: {
          hochzeitSeat: 0,
          clarified: true,
          clarificationTrickIndex: 2,
          partnerSeat: 1,
          silentSolo: false,
        },
      });

      assert.equal(effectiveAnnouncementMinCards(stateAt8, "re"), 8);
      assert.equal(effectiveAnnouncementMinCards(stateAt8, "no_90"), 7);
      assert.equal(effectiveAnnouncementMinCards(stateAt8, "no_60"), 6);
      assert.equal(effectiveAnnouncementMinCards(stateAt8, "no_30"), 5);
      assert.equal(effectiveAnnouncementMinCards(stateAt8, "schwarz"), 4);
      assert.equal(stateAt8.hands[0].length, 8);

      const okRes = transitionHand(
        stateAt8,
        0,
        { type: "announce", announcement: "re" },
        TEST_REGISTRY,
      );
      assert.equal(okRes.accepted, true);

      // With 5 completed tricks, seat 0 has 7 cards left => Re rejected (7 < 8)
      const stateAt7 = buildPlayState({
        rules,
        activeSeat: 0,
        contract: { type: "hochzeit" },
        parties: { type: "resolved", re: [0, 1], kontra: [2, 3] },
        completedTricksCount: 5,
        hochzeit: {
          hochzeitSeat: 0,
          clarified: true,
          clarificationTrickIndex: 2,
          partnerSeat: 1,
          silentSolo: false,
        },
      });
      assert.equal(stateAt7.hands[0].length, 7);
      const lateRes = transitionHand(
        stateAt7,
        0,
        { type: "announce", announcement: "re" },
        TEST_REGISTRY,
      );
      assert.equal(lateRes.accepted, false);

      // Clamping to >= 1 even if clarificationTrickIndex is large
      const clampedState = buildPlayState({
        rules,
        activeSeat: 0,
        contract: { type: "hochzeit" },
        parties: { type: "resolved", re: [0, 1], kontra: [2, 3] },
        hochzeit: {
          hochzeitSeat: 0,
          clarified: true,
          clarificationTrickIndex: 10,
          partnerSeat: 1,
          silentSolo: false,
        },
      });
      assert.equal(effectiveAnnouncementMinCards(clampedState, "schwarz"), 1);
    });

    it("does not shift announcement windows when hochzeitShiftRule is none", () => {
      const rules = make48Ruleset({
        announcements: { hochzeitShiftRule: "none" },
      });
      const state = buildPlayState({
        rules,
        activeSeat: 0,
        contract: { type: "hochzeit" },
        parties: { type: "resolved", re: [0, 1], kontra: [2, 3] },
        completedTricksCount: 4,
        hochzeit: {
          hochzeitSeat: 0,
          clarified: true,
          clarificationTrickIndex: 2,
          partnerSeat: 1,
          silentSolo: false,
        },
      });
      assert.equal(effectiveAnnouncementMinCards(state, "re"), 11);
    });
  });

  describe("Explicit meta_pass without pass spam", () => {
    it("omits meta_pass and rejects it when no non-pass meta actions exist", () => {
      const rules = make48Ruleset({
        announcements: { enabled: false },
        promotions: {
          schweineEnabled: false,
          schweineTiming: "disabled",
          superschweineEnabled: false,
          schweineInSolo: false,
        },
      });

      const state = buildPlayState({ rules, activeSeat: 0 });
      assert.deepEqual(legalMetaActionsForSeat(state, 0), []);
      assert.equal(hasAvailableMetaActions(state, 0), false);

      const res = transitionHand(
        state,
        0,
        { type: "meta_pass" },
        TEST_REGISTRY,
      );
      assert.equal(res.accepted, false);
      if (!res.accepted) {
        assert.equal(res.reason, "rule_violation");
      }
    });

    it("offers meta_pass when >= 1 meta action exists and suppresses further meta offers after passing", () => {
      const rules = make48Ruleset({
        promotions: {
          schweineEnabled: false,
          schweineTiming: "disabled",
          superschweineEnabled: false,
          schweineInSolo: false,
        },
      });

      const state = buildPlayState({ rules, activeSeat: 2 });
      const legal = legalMetaActionsForSeat(state, 2);
      assert.equal(hasAvailableMetaActions(state, 2), true);
      assert.ok(legal.some((a) => a.actionId === "meta:pass"));
      assert.ok(legal.some((a) => a.actionId === "meta:announce:re"));

      const passRes = transitionHand(
        state,
        2,
        { type: "meta_pass" },
        TEST_REGISTRY,
      );
      assert.equal(passRes.accepted, true);
      if (!passRes.accepted) return;

      assert.deepEqual(passRes.state.announcements.passedMetaSeats, [2]);
      assert.deepEqual(passRes.publicEvents, [{ type: "meta_pass", seat: 2 }]);
      assert.equal(passRes.state.activeSeat, 2);

      // Seat 2 now has no legal meta actions and cannot announce or pass again
      assert.deepEqual(legalMetaActionsForSeat(passRes.state, 2), []);
      assert.equal(hasAvailableMetaActions(passRes.state, 2), false);

      const lateAnnounce = transitionHand(
        passRes.state,
        2,
        { type: "announce", announcement: "re" },
        TEST_REGISTRY,
      );
      assert.equal(lateAnnounce.accepted, false);

      const doublePass = transitionHand(
        passRes.state,
        2,
        { type: "meta_pass" },
        TEST_REGISTRY,
      );
      assert.equal(doublePass.accepted, false);

      // Other seats remain unaffected
      assert.equal(hasAvailableMetaActions(passRes.state, 0), true);
    });
  });

  describe("Atomic rejections (duplicate, wrong-team, wrong-phase, wrong-seat)", () => {
    it("atomically rejects duplicate and wrong-team announcements without mutating state", () => {
      const rules = make48Ruleset();
      const state = buildPlayState({
        rules,
        activeSeat: 0,
        reAnnouncements: [
          { seat: 2, level: "re", trickIndex: 0, cardsRemaining: 12 },
        ],
      });
      const beforeHash = hashHandState(state);

      // Duplicate Re (partner seat 2 already announced Re)
      const dupRes = transitionHand(
        state,
        0,
        { type: "announce", announcement: "re" },
        TEST_REGISTRY,
      );
      assert.equal(dupRes.accepted, false);
      if (!dupRes.accepted) {
        assert.equal(dupRes.reason, "rule_violation");
      }
      assert.equal(hashHandState(dupRes.state), beforeHash);
      assert.equal(dupRes.state.step, state.step);

      // Wrong team: seat 0 is Re, tries to announce Kontra
      const wrongTeamRes = transitionHand(
        state,
        0,
        { type: "announce", announcement: "kontra" },
        TEST_REGISTRY,
      );
      assert.equal(wrongTeamRes.accepted, false);
      if (!wrongTeamRes.accepted) {
        assert.equal(wrongTeamRes.reason, "rule_violation");
      }
      assert.equal(hashHandState(wrongTeamRes.state), beforeHash);
    });

    it("rejects wrong-phase and wrong-seat direct applyMetaAction calls", () => {
      const rules = make48Ruleset();
      const reservationState = createInitialHandState({
        rules,
        seed: 7,
        dealer: 0,
      }).state;
      assert.equal(reservationState.phase, "reservations");
      assert.deepEqual(legalMetaActionsForSeat(reservationState, 1), []);
      assert.equal(hasAvailableMetaActions(reservationState, 1), false);

      const wrongPhase = applyMetaAction(reservationState, 1, {
        type: "announce",
        announcement: "re",
      });
      assert.equal(wrongPhase.accepted, false);
      if (!wrongPhase.accepted) {
        assert.equal(wrongPhase.reason, "wrong_phase");
      }

      const playState = buildPlayState({ rules, activeSeat: 0 });
      const wrongSeat = applyMetaAction(playState, 1, {
        type: "announce",
        announcement: "kontra",
      });
      assert.equal(wrongSeat.accepted, false);
      if (!wrongSeat.accepted) {
        assert.equal(wrongSeat.reason, "wrong_seat");
      }
    });
  });

  describe("Trump Promotions (Schweine and Superschweine)", () => {
    it("allows Schweine in normal contract only when holding both DA#0 and DA#1", () => {
      const rules = make48Ruleset({
        announcements: { enabled: false },
        promotions: {
          schweineEnabled: true,
          schweineTiming: "on_first_play",
          superschweineEnabled: true,
          schweineInSolo: false,
        },
      });

      const withBoth = buildPlayState({
        rules,
        activeSeat: 0,
        forceSeatCards: { 0: ["DA#0", "DA#1"] },
      });
      assert.deepEqual(
        legalActionsForHand(withBoth, TEST_REGISTRY).map((a) => a.actionId),
        ["meta:declare_schweine", "meta:pass"],
      );

      const declared = transitionHand(
        withBoth,
        0,
        { type: "declare_schweine" },
        TEST_REGISTRY,
      );
      assert.equal(declared.accepted, true);
      if (!declared.accepted) return;

      assert.equal(declared.state.promotions.schweineActive, true);
      assert.equal(declared.state.promotions.schweineSeat, 0);
      assert.equal(declared.state.activeSeat, 0);
      assert.deepEqual(declared.publicEvents, [
        { type: "schweine_declared", seat: 0, schweineType: "schweine" },
      ]);

      // Cannot declare Schweine a second time
      const dup = transitionHand(
        declared.state,
        0,
        { type: "declare_schweine" },
        TEST_REGISTRY,
      );
      assert.equal(dup.accepted, false);

      // Seat with only one DA cannot declare Schweine
      const withOne = buildPlayState({
        rules,
        activeSeat: 0,
        forceSeatCards: { 0: ["DA#0"], 1: ["DA#1"] },
      });
      assert.deepEqual(legalActionsForHand(withOne, TEST_REGISTRY), []);
      const oneRes = transitionHand(
        withOne,
        0,
        { type: "declare_schweine" },
        TEST_REGISTRY,
      );
      assert.equal(oneRes.accepted, false);
    });

    it("enforces before_first_card vs on_first_play timing and never mutates completed tricks", () => {
      const beforeFirstRules = make48Ruleset({
        announcements: { enabled: false },
        promotions: {
          schweineEnabled: true,
          schweineTiming: "before_first_card",
          superschweineEnabled: true,
          schweineInSolo: false,
        },
      });

      // Seat 0 before playing its first card (12 cards): allowed
      const s0 = buildPlayState({
        rules: beforeFirstRules,
        activeSeat: 0,
        completedTricksCount: 0,
        currentTrickPlaysCount: 0,
        forceSeatCards: { 0: ["DA#0", "DA#1"] },
      });
      assert.equal(s0.hands[0].length, 12);
      assert.equal(
        transitionHand(s0, 0, { type: "declare_schweine" }, TEST_REGISTRY)
          .accepted,
        true,
      );

      // Seat 1 (non-opening seat) on its first turn after seat 0 led Trick 1 (hands[1].length === 12): allowed!
      const sSeat1FirstTurn = buildPlayState({
        rules: beforeFirstRules,
        activeSeat: 1,
        completedTricksCount: 0,
        currentTrickPlaysCount: 1,
        forceSeatCards: {
          1: ["DA#0", "DA#1"],
          2: ["D9#0", "D9#1"],
        },
      });
      assert.equal(sSeat1FirstTurn.hands[0].length, 11);
      assert.equal(sSeat1FirstTurn.hands[1].length, 12);
      const seat1Declared = transitionHand(
        sSeat1FirstTurn,
        1,
        { type: "declare_schweine" },
        TEST_REGISTRY,
      );
      assert.equal(seat1Declared.accepted, true);
      if (!seat1Declared.accepted) return;

      // Seat 2 (still holding all 12 cards) can declare Superschweine under before_first_card
      const sSeat2FirstTurn = deepFreeze({
        ...seat1Declared.state,
        activeSeat: 2 as Seat,
      });
      assert.equal(sSeat2FirstTurn.hands[2].length, 12);
      assert.equal(
        transitionHand(
          sSeat2FirstTurn,
          2,
          { type: "declare_superschweine" },
          TEST_REGISTRY,
        ).accepted,
        true,
      );

      // After seat 1 has played its first card (hands[1].length === 11): rejected under before_first_card
      const sSeat1AfterFirstCard = buildPlayState({
        rules: beforeFirstRules,
        activeSeat: 1,
        completedTricksCount: 1,
        forceSeatCards: { 1: ["DA#0", "DA#1"] },
      });
      assert.equal(sSeat1AfterFirstCard.hands[1].length, 11);
      assert.equal(
        transitionHand(
          sSeat1AfterFirstCard,
          1,
          { type: "declare_schweine" },
          TEST_REGISTRY,
        ).accepted,
        false,
      );

      // Superschweine also rejected under before_first_card once the seat has played its first card
      const sSeat2AfterFirstCard = buildPlayState({
        rules: beforeFirstRules,
        activeSeat: 2,
        completedTricksCount: 1,
        promotions: { schweineSeat: 1, schweineActive: true },
        forceSeatCards: { 2: ["D9#0", "D9#1"] },
      });
      assert.equal(sSeat2AfterFirstCard.hands[2].length, 11);
      assert.equal(
        transitionHand(
          sSeat2AfterFirstCard,
          2,
          { type: "declare_superschweine" },
          TEST_REGISTRY,
        ).accepted,
        false,
      );

      // Under on_first_play: allowed after completed tricks as long as both Aces remain in hand,
      // and completed tricks remain completely unmutated!
      const onFirstPlayRules = make48Ruleset({
        announcements: { enabled: false },
        promotions: {
          schweineEnabled: true,
          schweineTiming: "on_first_play",
          superschweineEnabled: true,
          schweineInSolo: false,
        },
      });

      const sAfterTricks = buildPlayState({
        rules: onFirstPlayRules,
        activeSeat: 0,
        completedTricksCount: 3,
        forceSeatCards: {
          0: ["DA#0", "DA#1"],
          1: ["D9#0", "D9#1"],
        },
      });
      const tricksSnapshot = JSON.stringify(sAfterTricks.tricks);

      const schweineRes = transitionHand(
        sAfterTricks,
        0,
        { type: "declare_schweine" },
        TEST_REGISTRY,
      );
      assert.equal(schweineRes.accepted, true);
      if (!schweineRes.accepted) return;
      assert.equal(JSON.stringify(schweineRes.state.tricks), tricksSnapshot);

      // Now seat 1 can declare Superschweine with D9#0 + D9#1, also without mutating completed tricks
      const sSeat1 = deepFreeze({
        ...schweineRes.state,
        activeSeat: 1 as Seat,
      });
      assert.deepEqual(
        legalActionsForHand(sSeat1, TEST_REGISTRY).map((a) => a.actionId),
        ["meta:declare_superschweine", "meta:pass"],
      );
      const superRes = transitionHand(
        sSeat1,
        1,
        { type: "declare_superschweine" },
        TEST_REGISTRY,
      );
      assert.equal(superRes.accepted, true);
      if (!superRes.accepted) return;

      assert.equal(superRes.state.promotions.superschweineActive, true);
      assert.equal(superRes.state.promotions.superschweineSeat, 1);
      assert.deepEqual(superRes.publicEvents, [
        { type: "schweine_declared", seat: 1, schweineType: "superschweine" },
      ]);
      assert.equal(JSON.stringify(superRes.state.tricks), tricksSnapshot);
    });

    it("rejects Superschweine before Schweine is active or when disabled", () => {
      const rules = make48Ruleset({
        announcements: { enabled: false },
        promotions: {
          schweineEnabled: true,
          schweineTiming: "on_first_play",
          superschweineEnabled: true,
          schweineInSolo: false,
        },
      });

      const noSchweineYet = buildPlayState({
        rules,
        activeSeat: 1,
        forceSeatCards: { 1: ["D9#0", "D9#1"] },
      });
      assert.deepEqual(legalActionsForHand(noSchweineYet, TEST_REGISTRY), []);
      const resBefore = transitionHand(
        noSchweineYet,
        1,
        { type: "declare_superschweine" },
        TEST_REGISTRY,
      );
      assert.equal(resBefore.accepted, false);

      const disabledSuperRules = make48Ruleset({
        announcements: { enabled: false },
        promotions: {
          schweineEnabled: true,
          schweineTiming: "on_first_play",
          superschweineEnabled: false,
          schweineInSolo: false,
        },
      });
      const disabledState = buildPlayState({
        rules: disabledSuperRules,
        activeSeat: 1,
        promotions: { schweineSeat: 0, schweineActive: true },
        forceSeatCards: { 1: ["D9#0", "D9#1"] },
      });
      assert.deepEqual(legalActionsForHand(disabledState, TEST_REGISTRY), []);
      const resDisabled = transitionHand(
        disabledState,
        1,
        { type: "declare_superschweine" },
        TEST_REGISTRY,
      );
      assert.equal(resDisabled.accepted, false);
    });

    it("handles suit solos (schweineInSolo true vs false) and forbids non-suit solos", () => {
      const soloAllowedRules = make48Ruleset({
        announcements: { enabled: false },
        promotions: {
          schweineEnabled: true,
          schweineTiming: "on_first_play",
          superschweineEnabled: true,
          schweineInSolo: true,
        },
      });
      const soloForbiddenRules = make48Ruleset({
        announcements: { enabled: false },
        promotions: {
          schweineEnabled: true,
          schweineTiming: "on_first_play",
          superschweineEnabled: true,
          schweineInSolo: false,
        },
      });

      const suitSolos: Array<{
        family: SoloFamilyV3;
        aces: [PhysicalCardId, PhysicalCardId];
        nines: [PhysicalCardId, PhysicalCardId];
      }> = [
        { family: "clubs", aces: ["CA#0", "CA#1"], nines: ["C9#0", "C9#1"] },
        { family: "spades", aces: ["SA#0", "SA#1"], nines: ["S9#0", "S9#1"] },
        { family: "hearts", aces: ["HA#0", "HA#1"], nines: ["H9#0", "H9#1"] },
        { family: "diamonds", aces: ["DA#0", "DA#1"], nines: ["D9#0", "D9#1"] },
      ];

      for (const s of suitSolos) {
        // Allowed when schweineInSolo: true
        const okState = buildPlayState({
          rules: soloAllowedRules,
          activeSeat: 0,
          contract: { type: "solo", family: s.family },
          parties: {
            type: "resolved",
            re: [0],
            kontra: [1, 2, 3],
            soloSeat: 0,
          },
          forceSeatCards: { 0: s.aces, 1: s.nines },
        });
        const schw = transitionHand(
          okState,
          0,
          { type: "declare_schweine" },
          TEST_REGISTRY,
        );
        assert.equal(
          schw.accepted,
          true,
          `Expected Schweine allowed in ${s.family} solo when schweineInSolo=true`,
        );
        if (!schw.accepted) continue;

        const superState = deepFreeze({ ...schw.state, activeSeat: 1 as Seat });
        const sup = transitionHand(
          superState,
          1,
          { type: "declare_superschweine" },
          TEST_REGISTRY,
        );
        assert.equal(
          sup.accepted,
          true,
          `Expected Superschweine allowed in ${s.family} solo when schweineInSolo=true`,
        );

        // Forbidden when schweineInSolo: false
        const blockedState = buildPlayState({
          rules: soloForbiddenRules,
          activeSeat: 0,
          contract: { type: "solo", family: s.family },
          parties: {
            type: "resolved",
            re: [0],
            kontra: [1, 2, 3],
            soloSeat: 0,
          },
          forceSeatCards: { 0: s.aces },
        });
        assert.deepEqual(legalActionsForHand(blockedState, TEST_REGISTRY), []);
        assert.equal(
          transitionHand(
            blockedState,
            0,
            { type: "declare_schweine" },
            TEST_REGISTRY,
          ).accepted,
          false,
        );
      }

      // Non-suit solos: NEVER allowed even when schweineInSolo: true
      const nonSuitSolos: readonly SoloFamilyV3[] = [
        "queens",
        "jacks",
        "fleischlos",
      ];
      for (const family of nonSuitSolos) {
        const state = buildPlayState({
          rules: soloAllowedRules,
          activeSeat: 0,
          contract: { type: "solo", family },
          parties: {
            type: "resolved",
            re: [0],
            kontra: [1, 2, 3],
            soloSeat: 0,
          },
          forceSeatCards: { 0: ["DA#0", "DA#1", "CA#0", "CA#1"] },
        });
        assert.deepEqual(
          legalActionsForHand(state, TEST_REGISTRY),
          [],
          `Expected no Schweine in ${family} solo`,
        );
        assert.equal(
          transitionHand(state, 0, { type: "declare_schweine" }, TEST_REGISTRY)
            .accepted,
          false,
        );
      }
    });
  });
});
