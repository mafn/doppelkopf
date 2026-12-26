import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { ContractKindV3 } from "../../../src/lib/doppelkopf/v3/cards";
import { canonicalSortCards } from "../../../src/lib/doppelkopf/v3/codec";
import type { Seat } from "../../../src/lib/doppelkopf/v3/engine/contracts/core";
import type { PartyState } from "../../../src/lib/doppelkopf/v3/engine/contracts/state";
import {
  createInitialHandState,
  hashHandState,
  legalActionsForHand,
  transitionHand,
  type AuthoritativeHandStateV3,
  type PhaseHandlerRegistryV3,
} from "../../../src/lib/doppelkopf/v3/engine/kernel";
import { playPhaseHandler } from "../../../src/lib/doppelkopf/v3/phases/play";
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
  deepFreeze,
  type CompiledRulesetV3,
  type RulesetSpecV3,
} from "../../../src/lib/doppelkopf/v3/rules";

const PLAY_REGISTRY: PhaseHandlerRegistryV3 = {
  play: playPhaseHandler,
};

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
      dulleTieMode: "second_wins_except_last_trick",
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
      fiveNinesThrow: false,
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
 * Constructs a valid custom deal where `specifiedHands` lists cards to place
 * into each seat and the remaining cards of the deck are distributed cleanly.
 */
function buildCustomDeal(
  deckSize: 40 | 48,
  dealer: Seat,
  specifiedHands: Partial<Record<Seat, readonly PhysicalCardId[]>>,
): DealResult {
  const fullDeck = createDeck(deckSize);
  const cardsPerSeat = deckSize / 4;
  const used = new Set<PhysicalCardId>();
  const hands: Record<Seat, PhysicalCardId[]> = { 0: [], 1: [], 2: [], 3: [] };

  for (const seat of SEATS) {
    const cards = specifiedHands[seat] ?? [];
    for (const card of cards) {
      assert.ok(!used.has(card), `Duplicate card in custom deal: ${card}`);
      used.add(card);
      hands[seat].push(card);
    }
  }

  const remaining = fullDeck.filter((c) => !used.has(c));
  let idx = 0;
  for (const seat of SEATS) {
    while (hands[seat].length < cardsPerSeat) {
      const next = remaining[idx++];
      assert.ok(next !== undefined, "Ran out of cards building custom deal");
      hands[seat].push(next);
    }
  }

  const prng = createPrng(1, "deal");
  return {
    deckSize,
    dealer,
    openingSeat: openingSeatForDealer(dealer),
    hands: {
      0: canonicalSortCards(hands[0]) as PhysicalCardId[],
      1: canonicalSortCards(hands[1]) as PhysicalCardId[],
      2: canonicalSortCards(hands[2]) as PhysicalCardId[],
      3: canonicalSortCards(hands[3]) as PhysicalCardId[],
    },
    finalPrng: prng.snapshot(),
  };
}

function enterPlayState(options: {
  rules: CompiledRulesetV3;
  seed?: number;
  dealer?: Seat;
  dealOverride?: DealResult;
  contract?: ContractKindV3;
  parties?: PartyState;
  activeSeat?: Seat;
  hochzeitSeat?: Seat;
}): AuthoritativeHandStateV3 {
  const {
    rules,
    seed = 42,
    dealer = 3,
    dealOverride,
    contract = { type: "normal" },
    parties,
    activeSeat,
    hochzeitSeat,
  } = options;

  const init = createInitialHandState({
    rules,
    seed,
    dealer,
    dealOverride,
  });

  const resolvedParties: PartyState =
    parties ??
    (hochzeitSeat !== undefined
      ? { type: "contingent", hochzeitSeat }
      : init.state.parties);

  return deepFreeze<AuthoritativeHandStateV3>({
    ...init.state,
    phase: "play",
    activeSeat: activeSeat ?? init.state.openingSeat,
    contract,
    parties: resolvedParties,
    hochzeit:
      hochzeitSeat !== undefined
        ? {
            hochzeitSeat,
            clarified: false,
            clarificationTrickIndex: null,
            partnerSeat: null,
            silentSolo: false,
          }
        : init.state.hochzeit,
  });
}

function playToCompletion(
  initialState: AuthoritativeHandStateV3,
): AuthoritativeHandStateV3 {
  let state = initialState;
  const maxSteps = state.definition.rules.spec.deckSize + 4;
  let steps = 0;

  while (state.phase === "play") {
    assert.ok(steps < maxSteps, "Exceeded max steps playing hand");
    const seat = state.activeSeat!;
    const legal = legalActionsForHand(state, PLAY_REGISTRY);
    assert.ok(legal.length > 0, `Expected legal actions at step ${steps}`);
    const playAction = legal.find((a) => a.action.type === "play_card");
    assert.ok(
      playAction !== undefined,
      `Expected a play_card legal action at step ${steps}`,
    );
    const result = transitionHand(
      state,
      seat,
      playAction.action,
      PLAY_REGISTRY,
    );
    assert.equal(
      result.accepted,
      true,
      `Expected legal action ${playAction.actionId} to be accepted`,
    );
    state = result.state;
    steps += 1;
  }

  return state;
}

describe("ENG3-009: Card Play & Hochzeit Clarification", () => {
  describe("Full hands to completion and settlement", () => {
    it("plays a full 12-trick 48-card normal hand to completion and settles zero-sum", () => {
      const rules = make48Ruleset();
      // Seed 1 deals a 2v2 normal hand (CQ#0 and CQ#1 on different seats).
      const init = createInitialHandState({ rules, seed: 1, dealer: 3 });
      assert.equal(init.state.parties.type, "resolved");
      assert.equal(init.state.parties.re.length, 2);

      const start = enterPlayState({ rules, seed: 1, dealer: 3 });
      const end = playToCompletion(start);

      assert.equal(end.phase, "completed");
      assert.equal(end.activeSeat, null);
      assert.equal(end.tricks.length, 12);
      assert.equal(end.currentTrick, null);
      for (const seat of SEATS) {
        assert.equal(end.hands[seat].length, 0);
      }

      assert.ok(end.outcome !== null);
      assert.equal(end.outcome.type, "settled");
      const utilSum =
        end.outcome.utility[0] +
        end.outcome.utility[1] +
        end.outcome.utility[2] +
        end.outcome.utility[3];
      assert.equal(utilSum, 0);

      const summary = end.outcome.summary;
      assert.equal(
        (summary.reEyes as number) + (summary.kontraEyes as number),
        240,
      );
      assert.equal(summary.isSolo, false);

      // Canonical JSON hash must succeed (no undefined values in outcome.summary).
      const hash = hashHandState(end);
      assert.match(hash, /^v3h1:[0-9a-f]{32}$/);

      // Final event in log must be phase_changed -> completed.
      const lastEvent = end.publicEventLog[end.publicEventLog.length - 1];
      assert.deepEqual(lastEvent, {
        type: "phase_changed",
        phase: "completed",
      });
    });

    it("plays a full 12-trick solo hand to completion with 1v3 solo settlement", () => {
      const rules = make48Ruleset();
      const start = enterPlayState({
        rules,
        seed: 7,
        dealer: 3,
        contract: { type: "solo", family: "queens" },
        parties: {
          type: "resolved",
          re: [2],
          kontra: [0, 1, 3],
          soloSeat: 2,
        },
      });

      const end = playToCompletion(start);
      assert.equal(end.phase, "completed");
      assert.equal(end.tricks.length, 12);
      assert.ok(end.outcome !== null && end.outcome.type === "settled");
      assert.equal(end.outcome.summary.isSolo, true);

      const netValue = end.outcome.summary.netValue as number;
      assert.equal(end.outcome.utility[2], 3 * netValue);
      assert.equal(end.outcome.utility[0], -netValue);
      assert.equal(end.outcome.utility[1], -netValue);
      assert.equal(end.outcome.utility[3], -netValue);
      assert.match(hashHandState(end), /^v3h1:[0-9a-f]{32}$/);
    });

    it("plays a full 10-trick 40-card hand to completion and settles", () => {
      const rules = make40Ruleset();
      const deal = buildCustomDeal(40, 3, {
        0: ["CQ#0"],
        1: ["CQ#1"],
      });
      const start = enterPlayState({
        rules,
        seed: 10,
        dealer: 3,
        dealOverride: deal,
      });

      const end = playToCompletion(start);
      assert.equal(end.phase, "completed");
      assert.equal(end.tricks.length, 10);
      assert.ok(end.outcome !== null && end.outcome.type === "settled");
      assert.equal(
        (end.outcome.summary.reEyes as number) +
          (end.outcome.summary.kontraEyes as number),
        240,
      );
      assert.match(hashHandState(end), /^v3h1:[0-9a-f]{32}$/);
    });
  });

  describe("Follow enforcement, void evidence, and actor rotation", () => {
    it("enforces follow-suit/follow-trump, records publicVoidSuits, and rotates to trick winner", () => {
      const rules = make48Ruleset();
      // Seat 0 leads CA#0 (Clubs non-trump).
      // Seat 1 holds CK#0 and SA#0 -> must follow Clubs (SA#0 is illegal).
      // Seat 2 holds NO Clubs -> plays HA#0 (non-trump Hearts) -> void in "C" recorded!
      // Seat 3 holds CQ#0 (trump) and no Clubs -> trumps with CQ#0 -> void in "C" recorded, wins trick!
      const deal = buildCustomDeal(48, 3, {
        0: [
          "CA#0",
          "CA#1",
          "CT#0",
          "CT#1",
          "CK#1",
          "C9#0",
          "C9#1",
          "SA#1",
          "ST#0",
          "ST#1",
          "SK#0",
          "SK#1",
        ],
        1: [
          "CK#0",
          "SA#0",
          "S9#0",
          "S9#1",
          "HA#1",
          "HK#0",
          "HK#1",
          "H9#0",
          "H9#1",
          "DA#0",
          "DA#1",
          "DT#0",
        ],
        2: [
          "HA#0",
          "DT#1",
          "DK#0",
          "DK#1",
          "D9#0",
          "D9#1",
          "DJ#0",
          "DJ#1",
          "HJ#0",
          "HJ#1",
          "SJ#0",
          "SJ#1",
        ],
        3: [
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
          "HT#0",
          "HT#1",
        ],
      });

      let state = enterPlayState({
        rules,
        dealer: 3,
        dealOverride: deal,
        parties: { type: "resolved", re: [0, 3], kontra: [1, 2] },
      });

      // Seat 0 leads CA#0.
      const r0 = transitionHand(
        state,
        0,
        { type: "play_card", card: "CA#0" },
        PLAY_REGISTRY,
      );
      assert.equal(r0.accepted, true);
      state = r0.state;
      assert.equal(state.activeSeat, 1);
      assert.deepEqual(r0.publicEvents, [
        { type: "card_played", seat: 0, card: "CA#0" },
      ]);

      // Seat 1 tries to play SA (illegal because Seat 1 holds CK#0).
      const hashBeforeIllegal = hashHandState(state);
      const illegal = transitionHand(
        state,
        1,
        { type: "play_card", card: "SA" },
        PLAY_REGISTRY,
      );
      assert.equal(illegal.accepted, false);
      if (!illegal.accepted) {
        assert.equal(illegal.reason, "rule_violation");
      }
      assert.equal(hashHandState(illegal.state), hashBeforeIllegal);

      // Seat 1 tries a card not in hand and a malformed card ID.
      const notInHand = transitionHand(
        state,
        1,
        { type: "play_card", card: "CQ#0" },
        PLAY_REGISTRY,
      );
      assert.equal(notInHand.accepted, false);
      if (!notInHand.accepted) {
        assert.equal(notInHand.reason, "rule_violation");
      }

      const malformed = transitionHand(
        state,
        1,
        { type: "play_card", card: "ZZ" },
        PLAY_REGISTRY,
      );
      assert.equal(malformed.accepted, false);
      if (!malformed.accepted) {
        assert.equal(malformed.reason, "malformed_action");
      }

      // Seat 1 follows Clubs legally with CK.
      const r1 = transitionHand(
        state,
        1,
        { type: "play_card", card: "CK" },
        PLAY_REGISTRY,
      );
      assert.equal(r1.accepted, true);
      state = r1.state;
      assert.equal(state.activeSeat, 2);
      assert.deepEqual(state.publicVoidSuits[1], []);

      // Seat 2 has no Clubs, discards HA#0 -> void in "C" recorded.
      const r2 = transitionHand(
        state,
        2,
        { type: "play_card", card: "HA#0" },
        PLAY_REGISTRY,
      );
      assert.equal(r2.accepted, true);
      state = r2.state;
      assert.equal(state.activeSeat, 3);
      assert.deepEqual(state.publicVoidSuits[2], ["C"]);

      // Seat 3 has no Clubs, trumps with CQ#0 -> void in "C" recorded, wins trick, leads next!
      const r3 = transitionHand(
        state,
        3,
        { type: "play_card", card: "CQ#0" },
        PLAY_REGISTRY,
      );
      assert.equal(r3.accepted, true);
      state = r3.state;
      assert.equal(state.activeSeat, 3);
      assert.equal(state.currentTrick, null);
      assert.equal(state.tricks.length, 1);
      assert.equal(state.tricks[0]!.winner, 3);
      assert.deepEqual(state.publicVoidSuits[3], ["C"]);
      assert.deepEqual(r3.publicEvents, [
        { type: "card_played", seat: 3, card: "CQ#0" },
        {
          type: "trick_completed",
          trickIndex: 0,
          leader: 0,
          winner: 3,
          cards: ["CA#0", "CK#0", "HA#0", "CQ#0"],
          points: 29,
        },
      ]);

      // Trick 2: Seat 3 leads trump (CQ#1). Seat 0 has NO trump -> plays SA#1 -> void in "trump" recorded!
      const r4 = transitionHand(
        state,
        3,
        { type: "play_card", card: "CQ#1" },
        PLAY_REGISTRY,
      );
      assert.equal(r4.accepted, true);
      state = r4.state;
      assert.equal(state.activeSeat, 0);

      const r5 = transitionHand(
        state,
        0,
        { type: "play_card", card: "SA#1" },
        PLAY_REGISTRY,
      );
      assert.equal(r5.accepted, true);
      state = r5.state;
      assert.deepEqual(state.publicVoidSuits[0], ["trump"]);
    });

    it("collapses duplicate physical copies in legalActions and deterministically plays #0 before #1", () => {
      const rules = make48Ruleset();
      const deal = buildCustomDeal(48, 3, {
        0: ["HA#0", "HA#1", "CA#0", "CA#1"],
      });
      let state = enterPlayState({
        rules,
        dealer: 3,
        dealOverride: deal,
      });

      const legal = legalActionsForHand(state, PLAY_REGISTRY);
      const haActions = legal.filter((a) => a.actionId === "play:HA");
      assert.equal(haActions.length, 1);
      assert.deepEqual(haActions[0], {
        actionId: "play:HA",
        action: { type: "play_card", card: "HA" },
      });

      // Play canonical "HA" -> must resolve to "HA#0" first.
      const firstPlay = transitionHand(
        state,
        0,
        { type: "play_card", card: "HA" },
        PLAY_REGISTRY,
      );
      assert.equal(firstPlay.accepted, true);
      assert.deepEqual(firstPlay.publicEvents, [
        { type: "card_played", seat: 0, card: "HA#0" },
      ]);
      assert.equal(firstPlay.state.hands[0].includes("HA#0"), false);
      assert.equal(firstPlay.state.hands[0].includes("HA#1"), true);

      // A physical ID is accepted as an alias for the canonical card type.
      const explicitPlay = transitionHand(
        state,
        0,
        { type: "play_card", card: "CA#1" },
        PLAY_REGISTRY,
      );
      assert.equal(explicitPlay.accepted, true);
      assert.deepEqual(explicitPlay.publicEvents, [
        { type: "card_played", seat: 0, card: "CA#0" },
      ]);
      assert.equal(explicitPlay.state.hands[0].includes("CA#0"), false);
      assert.equal(explicitPlay.state.hands[0].includes("CA#1"), true);
    });
  });

  describe("Hochzeit clarification rules and boundaries", () => {
    function playTrick(
      state: AuthoritativeHandStateV3,
      cards: readonly [
        PhysicalCardId,
        PhysicalCardId,
        PhysicalCardId,
        PhysicalCardId,
      ],
    ): AuthoritativeHandStateV3 {
      let current = state;
      for (const card of cards) {
        const res = transitionHand(
          current,
          current.activeSeat!,
          { type: "play_card", card },
          PLAY_REGISTRY,
        );
        assert.equal(
          res.accepted,
          true,
          `Expected ${card} by seat ${String(current.activeSeat)} to be accepted`,
        );
        current = res.state;
      }
      return current;
    }

    it("clarifies on trick 1 under first_foreign_trick", () => {
      const rules = make48Ruleset({
        hochzeit: {
          enabled: true,
          findingRule: "first_foreign_trick",
          clarificationMaxTrick: 3,
          unresolvedFallback: "silent_solo",
          silentSoloEnabled: true,
        },
      });
      const deal = buildCustomDeal(48, 3, {
        0: ["CQ#0", "CQ#1", "C9#0"],
        1: ["CA#0"],
        2: ["CK#0"],
        3: ["C9#1"],
      });
      let state = enterPlayState({
        rules,
        dealer: 3,
        dealOverride: deal,
        contract: { type: "hochzeit" },
        hochzeitSeat: 0,
      });

      // Seat 0 leads C9#0, Seat 1 wins with CA#0 -> Seat 1 becomes Re partner!
      state = playTrick(state, ["C9#0", "CA#0", "CK#0", "C9#1"]);
      assert.equal(state.parties.type, "resolved");
      if (state.parties.type === "resolved") {
        assert.deepEqual(state.parties.re, [0, 1]);
        assert.deepEqual(state.parties.kontra, [2, 3]);
      }
      assert.deepEqual(state.hochzeit, {
        hochzeitSeat: 0,
        clarified: true,
        clarificationTrickIndex: 0,
        partnerSeat: 1,
        silentSolo: false,
      });
      assert.deepEqual(state.publicEventLog.at(-1), {
        type: "hochzeit_clarified",
        hochzeitSeat: 0,
        partnerSeat: 1,
        trickIndex: 0,
      });
    });

    it("ignores color trick and clarifies on trump trick under first_foreign_trump_trick", () => {
      const rules = make48Ruleset({
        hochzeit: {
          enabled: true,
          findingRule: "first_foreign_trump_trick",
          clarificationMaxTrick: 3,
          unresolvedFallback: "silent_solo",
          silentSoloEnabled: true,
        },
      });
      const deal = buildCustomDeal(48, 3, {
        0: ["CQ#0", "CQ#1", "C9#0", "D9#0"],
        1: ["CA#0", "HT#0"],
        2: ["CK#0", "D9#1"],
        3: ["C9#1", "DK#0"],
      });
      let state = enterPlayState({
        rules,
        dealer: 3,
        dealOverride: deal,
        contract: { type: "hochzeit" },
        hochzeitSeat: 0,
      });

      // Trick 1: Color trick (Clubs) won by foreign Seat 1 -> does NOT qualify!
      state = playTrick(state, ["C9#0", "CA#0", "CK#0", "C9#1"]);
      assert.equal(state.parties.type, "contingent");
      assert.equal(state.hochzeit.clarified, false);
      assert.equal(state.activeSeat, 1);

      // Trick 2: Seat 1 leads trump (HT#0) and wins -> qualifies!
      state = playTrick(state, ["HT#0", "D9#1", "DK#0", "D9#0"]);
      assert.equal(state.parties.type, "resolved");
      if (state.parties.type === "resolved") {
        assert.deepEqual(state.parties.re, [0, 1]);
        assert.deepEqual(state.parties.kontra, [2, 3]);
      }
      assert.equal(state.hochzeit.clarified, true);
      assert.equal(state.hochzeit.clarificationTrickIndex, 1);
      assert.equal(state.hochzeit.partnerSeat, 1);
    });

    it("ignores trump trick and clarifies on color trick under first_foreign_color_trick", () => {
      const rules = make48Ruleset({
        hochzeit: {
          enabled: true,
          findingRule: "first_foreign_color_trick",
          clarificationMaxTrick: 3,
          unresolvedFallback: "silent_solo",
          silentSoloEnabled: true,
        },
      });
      const deal = buildCustomDeal(48, 3, {
        0: ["CQ#0", "CQ#1", "D9#0", "C9#0"],
        1: ["HT#0", "CK#0"],
        2: ["D9#1", "CA#0"],
        3: ["DK#0", "C9#1"],
      });
      let state = enterPlayState({
        rules,
        dealer: 3,
        dealOverride: deal,
        contract: { type: "hochzeit" },
        hochzeitSeat: 0,
      });

      // Trick 1: Trump trick won by foreign Seat 1 -> does NOT qualify!
      state = playTrick(state, ["D9#0", "HT#0", "D9#1", "DK#0"]);
      assert.equal(state.parties.type, "contingent");
      assert.equal(state.hochzeit.clarified, false);
      assert.equal(state.activeSeat, 1);

      // Trick 2: Color trick (Clubs) won by foreign Seat 2 (CA#0) -> qualifies!
      state = playTrick(state, ["CK#0", "CA#0", "C9#1", "C9#0"]);
      assert.equal(state.parties.type, "resolved");
      if (state.parties.type === "resolved") {
        assert.deepEqual(state.parties.re, [0, 2]);
        assert.deepEqual(state.parties.kontra, [1, 3]);
      }
      assert.equal(state.hochzeit.clarified, true);
      assert.equal(state.hochzeit.clarificationTrickIndex, 1);
      assert.equal(state.hochzeit.partnerSeat, 2);
    });

    it("ignores 0-eye trick and clarifies on eye trick under first_foreign_eye_trick", () => {
      const rules = make48Ruleset({
        hochzeit: {
          enabled: true,
          findingRule: "first_foreign_eye_trick",
          clarificationMaxTrick: 3,
          unresolvedFallback: "silent_solo",
          silentSoloEnabled: true,
        },
      });
      // Trick 1: four 9s (0 eyes total) won by foreign Seat 1 (D9#0 trumps C9#0).
      // Trick 2: foreign Seat 3 wins a trick with points > 0.
      const zeroEyeDeal = buildCustomDeal(48, 3, {
        0: [
          "CQ#0",
          "CQ#1",
          "C9#0",
          "S9#0",
          "CA#0",
          "CA#1",
          "CT#0",
          "CT#1",
          "CK#0",
          "CK#1",
          "HA#0",
          "HA#1",
        ],
        1: [
          "D9#0",
          "S9#1",
          "SA#1",
          "ST#0",
          "ST#1",
          "SK#0",
          "SK#1",
          "HK#0",
          "HK#1",
          "H9#0",
          "H9#1",
          "SQ#0",
        ],
        2: [
          "C9#1",
          "SA#0",
          "DA#0",
          "DA#1",
          "DT#0",
          "DT#1",
          "DK#0",
          "DK#1",
          "DJ#0",
          "DJ#1",
          "HJ#0",
          "HJ#1",
        ],
        3: [
          "D9#1",
          "SQ#1",
          "HQ#0",
          "HQ#1",
          "DQ#0",
          "DQ#1",
          "CJ#0",
          "CJ#1",
          "SJ#0",
          "SJ#1",
          "HT#0",
          "HT#1",
        ],
      });

      let state = enterPlayState({
        rules,
        dealer: 3,
        dealOverride: zeroEyeDeal,
        contract: { type: "hochzeit" },
        hochzeitSeat: 0,
      });

      // Trick 1: C9#0 (0), D9#0 (0), C9#1 (0), D9#1 (0) -> Seat 1 wins with 0 eyes -> does NOT qualify!
      state = playTrick(state, ["C9#0", "D9#0", "C9#1", "D9#1"]);
      assert.equal(state.tricks[0]!.points, 0);
      assert.equal(state.tricks[0]!.winner, 1);
      assert.equal(state.parties.type, "contingent");
      assert.equal(state.hochzeit.clarified, false);

      // Trick 2: Seat 1 leads S9#1, Seat 2 plays SA#0 (11 eyes), Seat 3 trumps with HT#0 (10 eyes), Seat 0 follows S9#0 -> Seat 3 wins 21 eyes -> qualifies!
      state = playTrick(state, ["S9#1", "SA#0", "HT#0", "S9#0"]);
      assert.equal(state.tricks[1]!.points, 21);
      assert.equal(state.tricks[1]!.winner, 3);
      assert.equal(state.parties.type, "resolved");
      if (state.parties.type === "resolved") {
        assert.deepEqual(state.parties.re, [0, 3]);
        assert.deepEqual(state.parties.kontra, [1, 2]);
      }
      assert.equal(state.hochzeit.clarified, true);
      assert.equal(state.hochzeit.clarificationTrickIndex, 1);
      assert.equal(state.hochzeit.partnerSeat, 3);
    });

    it("clarifies on the exact trick 3 boundary when foreign seat wins trick 3", () => {
      const rules = make48Ruleset({
        hochzeit: {
          enabled: true,
          findingRule: "first_foreign_trick",
          clarificationMaxTrick: 3,
          unresolvedFallback: "redeal",
          silentSoloEnabled: false,
        },
      });
      // Seat 0 wins tricks 1 and 2; Seat 2 wins trick 3 with HT#1.
      const deal = buildCustomDeal(48, 3, {
        0: ["CQ#0", "CQ#1", "HT#0", "D9#0"],
        1: ["DK#0", "DJ#0", "D9#1"],
        2: ["DK#1", "DJ#1", "HT#1"],
        3: ["DT#0", "DT#1", "HJ#0"],
      });
      let state = enterPlayState({
        rules,
        dealer: 3,
        dealOverride: deal,
        contract: { type: "hochzeit" },
        hochzeitSeat: 0,
      });

      state = playTrick(state, ["HT#0", "DK#0", "DK#1", "DT#0"]);
      assert.equal(state.parties.type, "contingent");
      state = playTrick(state, ["CQ#0", "DJ#0", "DJ#1", "DT#1"]);
      assert.equal(state.parties.type, "contingent");

      // Trick 3 (index 2): Seat 2 wins with HT#1 -> clarifies with Seat 2!
      state = playTrick(state, ["D9#0", "D9#1", "HT#1", "HJ#0"]);
      assert.equal(state.phase, "play");
      assert.equal(state.parties.type, "resolved");
      if (state.parties.type === "resolved") {
        assert.deepEqual(state.parties.re, [0, 2]);
        assert.deepEqual(state.parties.kontra, [1, 3]);
      }
      assert.deepEqual(state.hochzeit, {
        hochzeitSeat: 0,
        clarified: true,
        clarificationTrickIndex: 2,
        partnerSeat: 2,
        silentSolo: false,
      });
    });

    it("resolves on trick 3 boundary and falls back to silent_solo when unresolved", () => {
      const rules = make48Ruleset({
        hochzeit: {
          enabled: true,
          findingRule: "first_foreign_trick",
          clarificationMaxTrick: 3,
          unresolvedFallback: "silent_solo",
          silentSoloEnabled: true,
        },
      });
      // Seat 0 wins tricks 1, 2, 3 with HT#0, HT#1, CQ#0.
      const deal = buildCustomDeal(48, 3, {
        0: ["CQ#0", "CQ#1", "HT#0", "HT#1"],
        1: ["D9#0", "DK#0", "DJ#0"],
        2: ["D9#1", "DK#1", "DJ#1"],
        3: ["DT#0", "DT#1", "HJ#0"],
      });
      let state = enterPlayState({
        rules,
        dealer: 3,
        dealOverride: deal,
        contract: { type: "hochzeit" },
        hochzeitSeat: 0,
      });

      // Trick 1 won by Seat 0 -> still contingent.
      state = playTrick(state, ["HT#0", "D9#0", "D9#1", "DT#0"]);
      assert.equal(state.parties.type, "contingent");
      assert.equal(state.hochzeit.clarified, false);

      // Trick 2 won by Seat 0 -> still contingent.
      state = playTrick(state, ["HT#1", "DK#0", "DK#1", "DT#1"]);
      assert.equal(state.parties.type, "contingent");
      assert.equal(state.hochzeit.clarified, false);

      // Trick 3 won by Seat 0 -> boundary reached -> silent_solo!
      state = playTrick(state, ["CQ#0", "DJ#0", "DJ#1", "HJ#0"]);
      assert.equal(state.phase, "play");
      assert.equal(state.parties.type, "resolved");
      if (state.parties.type === "resolved") {
        assert.deepEqual(state.parties.re, [0]);
        assert.deepEqual(state.parties.kontra, [1, 2, 3]);
        assert.equal(state.parties.soloSeat, 0);
      }
      assert.deepEqual(state.hochzeit, {
        hochzeitSeat: 0,
        clarified: true,
        clarificationTrickIndex: 2,
        partnerSeat: null,
        silentSolo: true,
      });
      assert.deepEqual(state.publicEventLog.at(-1), {
        type: "hochzeit_silent_solo",
        hochzeitSeat: 0,
        trickIndex: 2,
      });

      // Finish the hand and verify 1v3 solo settlement.
      const end = playToCompletion(state);
      assert.equal(end.phase, "completed");
      assert.ok(end.outcome !== null && end.outcome.type === "settled");
      assert.equal(end.outcome.summary.isSolo, true);
    });

    it("triggers redeal when unresolved at clarificationMaxTrick with unresolvedFallback=redeal", () => {
      const rules = make48Ruleset({
        hochzeit: {
          enabled: true,
          findingRule: "first_foreign_trick",
          clarificationMaxTrick: 3,
          unresolvedFallback: "redeal",
          silentSoloEnabled: false,
        },
      });
      const deal = buildCustomDeal(48, 3, {
        0: ["CQ#0", "CQ#1", "HT#0", "HT#1"],
        1: ["D9#0", "DK#0", "DJ#0"],
        2: ["D9#1", "DK#1", "DJ#1"],
        3: ["DT#0", "DT#1", "HJ#0"],
      });
      let state = enterPlayState({
        rules,
        dealer: 3,
        dealOverride: deal,
        contract: { type: "hochzeit" },
        hochzeitSeat: 0,
      });

      state = playTrick(state, ["HT#0", "D9#0", "D9#1", "DT#0"]);
      assert.equal(state.phase, "play");
      state = playTrick(state, ["HT#1", "DK#0", "DK#1", "DT#1"]);
      assert.equal(state.phase, "play");

      // Trick 3 won by Seat 0 -> redeal!
      state = playTrick(state, ["CQ#0", "DJ#0", "DJ#1", "HJ#0"]);
      assert.equal(state.phase, "completed");
      assert.equal(state.activeSeat, null);
      assert.equal(state.hochzeit.clarified, true);
      assert.deepEqual(state.outcome, {
        type: "redeal",
        reason: "hochzeit_unresolved",
        initiatorSeat: 0,
      });
      const lastEvent = state.publicEventLog[state.publicEventLog.length - 1];
      assert.deepEqual(lastEvent, {
        type: "phase_changed",
        phase: "completed",
      });
      assert.match(hashHandState(state), /^v3h1:[0-9a-f]{32}$/);
    });
  });

  describe("Final-trick Dulle exception (second_wins_except_last_trick)", () => {
    it("second Dulle wins in trick 1, but first Dulle wins in the final trick", () => {
      const rules = make40Ruleset({
        trump: {
          dulleTieMode: "second_wins_except_last_trick",
          normalTrumpSuit: "D",
        },
      });

      // Scenario A: Trick 1 (index 0) -> second HT beats first HT.
      const dealEarly = buildCustomDeal(40, 3, {
        0: ["HT#0", "CQ#0"],
        1: ["HT#1", "CQ#1"],
        2: ["DK#0"],
        3: ["DK#1"],
      });
      let stateEarly = enterPlayState({
        rules,
        dealer: 3,
        dealOverride: dealEarly,
      });
      for (const card of ["HT#0", "HT#1", "DK#0", "DK#1"] as const) {
        const res = transitionHand(
          stateEarly,
          stateEarly.activeSeat!,
          { type: "play_card", card },
          PLAY_REGISTRY,
        );
        assert.equal(res.accepted, true);
        stateEarly = res.state;
      }
      assert.equal(stateEarly.tricks[0]!.winner, 1);

      // Scenario B: Save HT#0 (Seat 0) and HT#1 (Seat 1) for the 10th (final) trick!
      const dealFinal = buildCustomDeal(40, 3, {
        0: [
          "HT#0",
          "CQ#0",
          "SQ#0",
          "HQ#0",
          "DQ#0",
          "CJ#0",
          "SJ#0",
          "HJ#0",
          "DJ#0",
          "DA#0",
        ],
        1: [
          "HT#1",
          "CQ#1",
          "SQ#1",
          "HQ#1",
          "DQ#1",
          "CJ#1",
          "SJ#1",
          "HJ#1",
          "DJ#1",
          "DA#1",
        ],
        2: [
          "CA#0",
          "CT#0",
          "CK#0",
          "SA#0",
          "ST#0",
          "SK#0",
          "HA#0",
          "HK#0",
          "DT#0",
          "DK#0",
        ],
        3: [
          "CA#1",
          "CT#1",
          "CK#1",
          "SA#1",
          "ST#1",
          "SK#1",
          "HA#1",
          "HK#1",
          "DT#1",
          "DK#1",
        ],
      });
      let stateFinal = enterPlayState({
        rules,
        dealer: 3,
        dealOverride: dealFinal,
      });

      // Play tricks 1..9 avoiding HT#0 and HT#1 until only 1 card remains per seat.
      for (let trick = 0; trick < 9; trick++) {
        for (let p = 0; p < 4; p++) {
          const seat = stateFinal.activeSeat!;
          const legal = legalActionsForHand(stateFinal, PLAY_REGISTRY);
          const nonDulle = legal.find(
            (a) => a.action.type === "play_card" && a.action.card !== "HT",
          );
          const chosen =
            nonDulle ?? legal.find((a) => a.action.type === "play_card")!;
          const res = transitionHand(
            stateFinal,
            seat,
            chosen.action,
            PLAY_REGISTRY,
          );
          assert.equal(res.accepted, true);
          stateFinal = res.state;
        }
      }

      assert.equal(stateFinal.tricks.length, 9);
      assert.deepEqual(stateFinal.hands[0], ["HT#0"]);
      assert.deepEqual(stateFinal.hands[1], ["HT#1"]);

      // Determine which of Seat 0 or Seat 1 plays HT first in the final trick.
      const finalLeader = stateFinal.activeSeat!;
      const order: Seat[] = [
        finalLeader,
        ((finalLeader + 1) % 4) as Seat,
        ((finalLeader + 2) % 4) as Seat,
        ((finalLeader + 3) % 4) as Seat,
      ];
      const firstDulleSeat = order.find((s) => s === 0 || s === 1)!;

      for (let p = 0; p < 4; p++) {
        const seat = stateFinal.activeSeat!;
        const legal = legalActionsForHand(stateFinal, PLAY_REGISTRY);
        assert.equal(legal.length, 1);
        const res = transitionHand(
          stateFinal,
          seat,
          legal[0]!.action,
          PLAY_REGISTRY,
        );
        assert.equal(res.accepted, true);
        stateFinal = res.state;
      }

      assert.equal(stateFinal.phase, "completed");
      assert.equal(stateFinal.tricks.length, 10);
      // In the final trick, the FIRST Dulle played wins!
      assert.equal(stateFinal.tricks[9]!.winner, firstDulleSeat);
    });
  });

  describe("Composed meta-actions and card play in playPhaseHandler", () => {
    it("exposes and applies announce + play_card through playPhaseHandler via transitionHand", () => {
      const rules = make48Ruleset();
      const deal = buildCustomDeal(48, 3, {
        0: ["CQ#0", "CA#0"],
        2: ["CQ#1"],
      });
      const start = enterPlayState({
        rules,
        dealer: 3,
        dealOverride: deal,
      });

      const legalBefore = legalActionsForHand(start, PLAY_REGISTRY);
      assert.ok(
        legalBefore.some((a) => a.actionId === "meta:announce:re"),
        "Expected meta:announce:re in composed play legal actions",
      );
      assert.equal(
        legalBefore.some((a) => a.actionId === "meta:pass"),
        false,
        "meta:pass must never be offered in play legal actions",
      );
      assert.ok(
        legalBefore.some((a) => a.action.type === "play_card"),
        "Expected play_card actions in composed play legal actions",
      );

      // Seat 0 announces Re through playPhaseHandler without advancing activeSeat.
      const announced = transitionHand(
        start,
        0,
        { type: "announce", announcement: "re" },
        PLAY_REGISTRY,
      );
      assert.equal(announced.accepted, true);
      if (!announced.accepted) return;
      assert.equal(announced.state.activeSeat, 0);
      assert.equal(announced.state.announcements.re.length, 1);
      assert.equal(announced.state.announcements.re[0]!.level, "re");
      assert.deepEqual(announced.publicEvents, [
        { type: "announcement", seat: 0, announcement: "re" },
      ]);

      // Seat 0 then plays CA#0 through the same playPhaseHandler, advancing activeSeat to 1.
      const played = transitionHand(
        announced.state,
        0,
        { type: "play_card", card: "CA#0" },
        PLAY_REGISTRY,
      );
      assert.equal(played.accepted, true);
      if (!played.accepted) return;
      assert.equal(played.state.activeSeat, 1);
      assert.equal(played.state.announcements.re.length, 1);
      assert.deepEqual(played.publicEvents, [
        { type: "card_played", seat: 0, card: "CA#0" },
      ]);
    });

    it("auto-triggers Schweine on first DA play under schweineTiming='on_first_play' and beats Dulle", () => {
      const rules = make48Ruleset({
        promotions: {
          schweineEnabled: true,
          schweineTiming: "on_first_play",
          superschweineEnabled: false,
          schweineInSolo: false,
        },
      });
      const deal = buildCustomDeal(48, 3, {
        0: ["HT#0", "CQ#0"],
        1: ["DA#0", "DA#1", "CQ#1"],
        2: ["D9#0"],
        3: ["D9#1"],
      });
      let state = enterPlayState({
        rules,
        dealer: 3,
        dealOverride: deal,
      });

      // Seat 0 leads Dulle (HT#0).
      const r0 = transitionHand(
        state,
        0,
        { type: "play_card", card: "HT#0" },
        PLAY_REGISTRY,
      );
      assert.equal(r0.accepted, true);
      if (!r0.accepted) return;
      state = r0.state;
      assert.equal(state.promotions.schweineActive, false);

      // Seat 1 holds both DA#0 and DA#1 and plays DA#0 -> auto-triggers Schweine!
      const r1 = transitionHand(
        state,
        1,
        { type: "play_card", card: "DA#0" },
        PLAY_REGISTRY,
      );
      assert.equal(r1.accepted, true);
      if (!r1.accepted) return;
      state = r1.state;
      assert.equal(state.promotions.schweineActive, true);
      assert.equal(state.promotions.schweineSeat, 1);
      assert.deepEqual(r1.publicEvents, [
        { type: "schweine_declared", seat: 1, schweineType: "schweine" },
        { type: "card_played", seat: 1, card: "DA#0" },
      ]);

      // Complete the trick: Seat 1's promoted Schwein beats Seat 0's Dulle!
      const r2 = transitionHand(
        state,
        2,
        { type: "play_card", card: "D9#0" },
        PLAY_REGISTRY,
      );
      assert.equal(r2.accepted, true);
      if (!r2.accepted) return;
      const r3 = transitionHand(
        r2.state,
        3,
        { type: "play_card", card: "D9#1" },
        PLAY_REGISTRY,
      );
      assert.equal(r3.accepted, true);
      if (!r3.accepted) return;

      assert.equal(r3.state.tricks.length, 1);
      assert.equal(r3.state.tricks[0]!.winner, 1);
      assert.equal(r3.state.activeSeat, 1);
    });

    it("does NOT auto-trigger Schweine on DA play under schweineTiming='before_first_card'", () => {
      const rules = make48Ruleset({
        promotions: {
          schweineEnabled: true,
          schweineTiming: "before_first_card",
          superschweineEnabled: false,
          schweineInSolo: false,
        },
      });
      const deal = buildCustomDeal(48, 3, {
        0: ["DA#0", "DA#1", "CQ#0"],
        1: ["CQ#1"],
      });
      const start = enterPlayState({
        rules,
        dealer: 3,
        dealOverride: deal,
      });

      const r0 = transitionHand(
        start,
        0,
        { type: "play_card", card: "DA#0" },
        PLAY_REGISTRY,
      );
      assert.equal(r0.accepted, true);
      if (!r0.accepted) return;
      assert.equal(r0.state.promotions.schweineActive, false);
      assert.equal(r0.state.promotions.schweineSeat, null);
      assert.deepEqual(r0.publicEvents, [
        { type: "card_played", seat: 0, card: "DA#0" },
      ]);
    });
  });
});
