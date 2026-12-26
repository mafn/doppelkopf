import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { RulesetV3 } from "../../../src/lib/doppelkopf/v3/engine/contracts/core";
import {
  COMPILED_RULESET_SCHEMA,
  RULESET_SPEC_SCHEMA,
  RulesetCompileError,
  compileRuleset,
  compileRulesetOrThrow,
  deepFreeze,
  type CompiledRulesetV3,
  type RulesetDiagnostic,
  type RulesetSpecV3,
} from "../../../src/lib/doppelkopf/v3/rules";

function makeValid48Spec(overrides?: Partial<RulesetSpecV3>): RulesetSpecV3 {
  return {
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
}

function makeValid40Spec(overrides?: Partial<RulesetSpecV3>): RulesetSpecV3 {
  return {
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
      findingRule: "first_foreign_trump_trick",
      clarificationMaxTrick: 3,
      unresolvedFallback: "redeal",
      silentSoloEnabled: false,
    },
    armut: {
      enabled: false,
      maxTrumpsToDeclare: 2,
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
      hochzeitShiftRule: "none",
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
      fiveKingsThrow: false,
      noTrumpThrow: false,
    },
    session: {
      bockEnabled: true,
      pflichtsoloEnabled: false,
      dealerRotation: "clockwise",
    },
    ...overrides,
  };
}

function assertHasDiagnostic(
  diagnostics: readonly RulesetDiagnostic[],
  code: RulesetDiagnostic["code"],
  path?: string,
): void {
  const match = diagnostics.find(
    (d) => d.code === code && (path === undefined || d.path === path),
  );
  assert.ok(
    match,
    `Expected diagnostic (${code}${path !== undefined ? `, path="${path}"` : ""}) in: ${JSON.stringify(diagnostics)}`,
  );
}

describe("ENG3-004 Declarative Rules Compiler", () => {
  describe("valid compilation & derived snapshots", () => {
    it("compiles a valid 48-card spec and produces exact derived effects", () => {
      const spec = makeValid48Spec();
      const result = compileRuleset(spec);
      assert.equal(result.ok, true);
      if (!result.ok) {
        return;
      }

      const compiled: CompiledRulesetV3 = result.ruleset;
      // Compile-time check: CompiledRulesetV3 is assignable to RulesetV3
      const asContract: RulesetV3 = compiled;
      assert.equal(asContract.hash, compiled.hash);

      assert.equal(compiled.schema, COMPILED_RULESET_SCHEMA);
      assert.equal(compiled.id, "turnier-48-v1");
      assert.match(compiled.hash, /^v3h1:[0-9a-f]{32}$/);
      assert.match(compiled.mechanicsHash, /^v3h1:[0-9a-f]{32}$/);

      assert.deepEqual(compiled.derived, {
        cardsPerSeat: 12,
        tricksPerHand: 12,
        totalEyes: 240,
        phases: {
          povertyEnabled: true,
          hochzeitEnabled: true,
          announcementsEnabled: true,
          schweineEnabled: true,
          superschweineEnabled: true,
          throwEnabled: true,
        },
        reservationPrecedenceRank: {
          throw: 0,
          pflichtsolo: 1,
          lustsolo: 2,
          armut: 3,
          hochzeit: 4,
        },
        enabledSoloFamilySet: [
          "clubs",
          "diamonds",
          "fleischlos",
          "hearts",
          "jacks",
          "queens",
          "spades",
        ],
        announcementWindows: {
          reKontraMinCards: 11,
          no90MinCards: 10,
          no60MinCards: 9,
          no30MinCards: 8,
          schwarzMinCards: 7,
        },
        trumpConfig: {
          deckSize: 48,
          dulleTieMode: "second_wins_except_last_trick",
          normalTrumpSuit: "D",
          schweineEnabled: true,
          superschweineEnabled: true,
          schweineInSolo: false,
        },
      });
    });

    it("compiles a valid 40-card spec and produces exact derived effects", () => {
      const compiled = compileRulesetOrThrow(makeValid40Spec());

      assert.equal(compiled.schema, COMPILED_RULESET_SCHEMA);
      assert.equal(compiled.id, "private-40-v1");
      assert.deepEqual(compiled.derived, {
        cardsPerSeat: 10,
        tricksPerHand: 10,
        totalEyes: 240,
        phases: {
          povertyEnabled: false,
          hochzeitEnabled: true,
          announcementsEnabled: true,
          schweineEnabled: false,
          superschweineEnabled: false,
          throwEnabled: false,
        },
        reservationPrecedenceRank: {
          pflichtsolo: 0,
          lustsolo: 1,
          hochzeit: 2,
          armut: 3,
          throw: 4,
        },
        enabledSoloFamilySet: ["clubs", "fleischlos", "jacks", "queens"],
        announcementWindows: {
          reKontraMinCards: 9,
          no90MinCards: 8,
          no60MinCards: 7,
          no30MinCards: 6,
          schwarzMinCards: 5,
        },
        trumpConfig: {
          deckSize: 40,
          dulleTieMode: "second_wins",
          normalTrumpSuit: "D",
          schweineEnabled: false,
          superschweineEnabled: false,
          schweineInSolo: false,
        },
      });
    });
  });

  describe("deterministic hashing & mechanicsHash equivalence", () => {
    it("produces identical hashes regardless of object key order or enabledFamilies order", () => {
      const base = makeValid48Spec();
      const reordered: Record<string, unknown> = {
        session: {
          dealerRotation: base.session.dealerRotation,
          pflichtsoloEnabled: base.session.pflichtsoloEnabled,
          bockEnabled: base.session.bockEnabled,
        },
        redeals: { ...base.redeals },
        scoring: {
          soloMultiplier: base.scoring.soloMultiplier,
          tie120Winner: base.scoring.tie120Winner,
          againstTheOldBonus: base.scoring.againstTheOldBonus,
          specialsInSolo: base.scoring.specialsInSolo,
          specials: {
            karlchenGefangen: base.scoring.specials.karlchenGefangen,
            karlchen: base.scoring.specials.karlchen,
            doppelkopf: base.scoring.specials.doppelkopf,
            fuchsGefangen: base.scoring.specials.fuchsGefangen,
          },
        },
        announcements: { ...base.announcements },
        promotions: { ...base.promotions },
        trump: { ...base.trump },
        armut: { ...base.armut },
        hochzeit: { ...base.hochzeit },
        solos: {
          soloLeader: base.solos.soloLeader,
          reservationPrecedence: [...base.solos.reservationPrecedence],
          enabledFamilies: [...base.solos.enabledFamilies].reverse(),
        },
        deckSize: base.deckSize,
        id: base.id,
        schema: base.schema,
      };

      const a = compileRulesetOrThrow(base);
      const b = compileRulesetOrThrow(reordered);

      assert.equal(a.hash, b.hash);
      assert.equal(a.mechanicsHash, b.mechanicsHash);
      assert.deepEqual(a.spec, b.spec);
      assert.deepEqual(a.derived, b.derived);
    });

    it("keeps mechanicsHash equal when only id changes, while changing hash", () => {
      const a = compileRulesetOrThrow(makeValid48Spec({ id: "pack-alpha" }));
      const b = compileRulesetOrThrow(makeValid48Spec({ id: "pack-beta" }));

      assert.equal(a.mechanicsHash, b.mechanicsHash);
      assert.notEqual(a.hash, b.hash);
    });

    it("changes both hash and mechanicsHash when any strategic axis changes", () => {
      const base = makeValid48Spec();
      const modified = makeValid48Spec({
        trump: {
          dulleTieMode: "first_wins",
          normalTrumpSuit: "D",
        },
      });

      const a = compileRulesetOrThrow(base);
      const b = compileRulesetOrThrow(modified);

      assert.notEqual(a.mechanicsHash, b.mechanicsHash);
      assert.notEqual(a.hash, b.hash);
    });

    it("matches pinned golden hash snapshots", () => {
      const c48 = compileRulesetOrThrow(makeValid48Spec());
      const c40 = compileRulesetOrThrow(makeValid40Spec());

      assert.equal(c48.hash, "v3h1:b2be267c1996618398de48634d63c799");
      assert.equal(c48.mechanicsHash, "v3h1:97906331f77a2f010c5a372a1a44861a");
      assert.equal(c40.hash, "v3h1:81054891a39cc73e610fd6bd6ce9b68f");
      assert.equal(c40.mechanicsHash, "v3h1:77960ae1c3619d74b4ab758679df970d");
    });
  });

  describe("unknown keys, UI flags, and callbacks rejection", () => {
    it("rejects getters in fields and enum arrays without invoking them", () => {
      const read = () => {
        throw new Error("getter must not run");
      };
      const spec = makeValid48Spec();
      const field = Object.defineProperty({ ...spec }, "deckSize", {
        get: read,
      });
      const families = Object.defineProperty(
        [...spec.solos.enabledFamilies],
        "0",
        {
          get: read,
        },
      );
      const array = {
        ...spec,
        solos: { ...spec.solos, enabledFamilies: families },
      };

      for (const [input, path] of [
        [field, "deckSize"],
        [array, "solos.enabledFamilies[0]"],
      ] as const) {
        const result = compileRuleset(input);
        assert.equal(result.ok, false);
        if (!result.ok) {
          assert.ok(
            result.diagnostics.some(
              (entry) =>
                entry.code === "FUNCTION_NOT_ALLOWED" && entry.path === path,
            ),
          );
        }
      }
    });

    it("rejects unknown keys and UI flags at root and nested sections", () => {
      const withRootUi = {
        ...makeValid48Spec(),
        displayName: "Turnier",
        badgeColor: "#fff",
      };
      const r1 = compileRuleset(withRootUi);
      assert.equal(r1.ok, false);
      if (!r1.ok) {
        assertHasDiagnostic(r1.diagnostics, "UNKNOWN_KEY", "displayName");
        assertHasDiagnostic(r1.diagnostics, "UNKNOWN_KEY", "badgeColor");
      }

      const base = makeValid48Spec();
      const withNestedUnknown = {
        ...base,
        solos: { ...base.solos, customSolo: true },
        hochzeit: { ...base.hochzeit, tooltip: "Marry" },
        armut: { ...base.armut, uiHint: "Poverty" },
        trump: { ...base.trump, trumpColor: "red" },
        promotions: { ...base.promotions, animation: "bounce" },
        announcements: { ...base.announcements, timeoutMs: 5000 },
        scoring: {
          ...base.scoring,
          customBonus: 2,
          specials: { ...base.scoring.specials, extraSpecial: true },
        },
        redeals: { ...base.redeals, autoRedeal: true },
        session: { ...base.session, maxRounds: 24 },
      };

      const r2 = compileRuleset(withNestedUnknown);
      assert.equal(r2.ok, false);
      if (!r2.ok) {
        assertHasDiagnostic(r2.diagnostics, "UNKNOWN_KEY", "solos.customSolo");
        assertHasDiagnostic(r2.diagnostics, "UNKNOWN_KEY", "hochzeit.tooltip");
        assertHasDiagnostic(r2.diagnostics, "UNKNOWN_KEY", "armut.uiHint");
        assertHasDiagnostic(r2.diagnostics, "UNKNOWN_KEY", "trump.trumpColor");
        assertHasDiagnostic(
          r2.diagnostics,
          "UNKNOWN_KEY",
          "promotions.animation",
        );
        assertHasDiagnostic(
          r2.diagnostics,
          "UNKNOWN_KEY",
          "announcements.timeoutMs",
        );
        assertHasDiagnostic(
          r2.diagnostics,
          "UNKNOWN_KEY",
          "scoring.customBonus",
        );
        assertHasDiagnostic(
          r2.diagnostics,
          "UNKNOWN_KEY",
          "scoring.specials.extraSpecial",
        );
        assertHasDiagnostic(
          r2.diagnostics,
          "UNKNOWN_KEY",
          "redeals.autoRedeal",
        );
        assertHasDiagnostic(r2.diagnostics, "UNKNOWN_KEY", "session.maxRounds");
      }
    });

    it("rejects functions and callbacks anywhere in the spec", () => {
      const rRoot = compileRuleset(() => makeValid48Spec());
      assert.equal(rRoot.ok, false);
      if (!rRoot.ok) {
        assertHasDiagnostic(rRoot.diagnostics, "FUNCTION_NOT_ALLOWED", "");
      }

      const withCallback = {
        ...makeValid48Spec(),
        onScore: () => 0,
        trump: {
          dulleTieMode: () => "second_wins",
          normalTrumpSuit: "D",
        },
      };
      const rField = compileRuleset(withCallback);
      assert.equal(rField.ok, false);
      if (!rField.ok) {
        assertHasDiagnostic(
          rField.diagnostics,
          "FUNCTION_NOT_ALLOWED",
          "onScore",
        );
        assertHasDiagnostic(rField.diagnostics, "UNKNOWN_KEY", "onScore");
        assertHasDiagnostic(
          rField.diagnostics,
          "FUNCTION_NOT_ALLOWED",
          "trump.dulleTieMode",
        );
      }
    });

    it("rejects symbol keys and non-plain objects", () => {
      const sym = Symbol("hidden");
      const withSym = { ...makeValid48Spec(), [sym]: true };
      const rSym = compileRuleset(withSym);
      assert.equal(rSym.ok, false);
      if (!rSym.ok) {
        assertHasDiagnostic(rSym.diagnostics, "UNKNOWN_KEY", "Symbol(hidden)");
      }

      for (const bad of [
        null,
        undefined,
        42,
        "str",
        [],
        new Date(),
        new Map(),
      ]) {
        const res = compileRuleset(bad);
        assert.equal(res.ok, false);
        if (!res.ok) {
          assertHasDiagnostic(res.diagnostics, "INVALID_ROOT", "");
        }
      }
    });
  });

  describe("incompatible combination matrix (fail closed)", () => {
    it("rejects Superschweine without Schweine", () => {
      const base = makeValid48Spec();
      const res = compileRuleset({
        ...base,
        promotions: {
          schweineEnabled: false,
          schweineTiming: "disabled",
          superschweineEnabled: true,
          schweineInSolo: false,
        },
      });
      assert.equal(res.ok, false);
      if (!res.ok) {
        assertHasDiagnostic(
          res.diagnostics,
          "INCOMPATIBLE_COMBINATION",
          "promotions.superschweineEnabled",
        );
      }
    });

    it("rejects schweineInSolo when Schweine are disabled", () => {
      const base = makeValid48Spec();
      const res = compileRuleset({
        ...base,
        promotions: {
          schweineEnabled: false,
          schweineTiming: "disabled",
          superschweineEnabled: false,
          schweineInSolo: true,
        },
      });
      assert.equal(res.ok, false);
      if (!res.ok) {
        assertHasDiagnostic(
          res.diagnostics,
          "INCOMPATIBLE_COMBINATION",
          "promotions.schweineInSolo",
        );
      }
    });

    it("rejects pflichtsoloEnabled when solos.enabledFamilies is empty", () => {
      const base = makeValid48Spec();
      const res = compileRuleset({
        ...base,
        solos: {
          ...base.solos,
          enabledFamilies: [],
        },
        session: {
          ...base.session,
          pflichtsoloEnabled: true,
        },
      });
      assert.equal(res.ok, false);
      if (!res.ok) {
        assertHasDiagnostic(
          res.diagnostics,
          "INCOMPATIBLE_COMBINATION",
          "session.pflichtsoloEnabled",
        );
      }
    });

    it("rejects Superschweine on a 40-card deck", () => {
      const base = makeValid40Spec();
      const res = compileRuleset({
        ...base,
        promotions: {
          schweineEnabled: true,
          schweineTiming: "on_first_play",
          superschweineEnabled: true,
          schweineInSolo: false,
        },
      });
      assert.equal(res.ok, false);
      if (!res.ok) {
        assertHasDiagnostic(
          res.diagnostics,
          "INCOMPATIBLE_COMBINATION",
          "promotions.superschweineEnabled",
        );
      }
    });

    it("rejects fiveNinesThrow on a 40-card deck", () => {
      const base = makeValid40Spec();
      const res = compileRuleset({
        ...base,
        redeals: {
          ...base.redeals,
          fiveNinesThrow: true,
        },
      });
      assert.equal(res.ok, false);
      if (!res.ok) {
        assertHasDiagnostic(
          res.diagnostics,
          "INCOMPATIBLE_COMBINATION",
          "redeals.fiveNinesThrow",
        );
      }
    });

    it("rejects mismatched schweineEnabled and schweineTiming", () => {
      const base = makeValid48Spec();

      const enabledButDisabledTiming = compileRuleset({
        ...base,
        promotions: {
          schweineEnabled: true,
          schweineTiming: "disabled",
          superschweineEnabled: false,
          schweineInSolo: false,
        },
      });
      assert.equal(enabledButDisabledTiming.ok, false);
      if (!enabledButDisabledTiming.ok) {
        assertHasDiagnostic(
          enabledButDisabledTiming.diagnostics,
          "INCOMPATIBLE_COMBINATION",
          "promotions.schweineTiming",
        );
      }

      const disabledButActiveTiming = compileRuleset({
        ...base,
        promotions: {
          schweineEnabled: false,
          schweineTiming: "before_first_card",
          superschweineEnabled: false,
          schweineInSolo: false,
        },
      });
      assert.equal(disabledButActiveTiming.ok, false);
      if (!disabledButActiveTiming.ok) {
        assertHasDiagnostic(
          disabledButActiveTiming.diagnostics,
          "INCOMPATIBLE_COMBINATION",
          "promotions.schweineTiming",
        );
      }
    });

    it("rejects out-of-order or out-of-range announcement thresholds", () => {
      const base = makeValid48Spec();

      const outOfOrder = compileRuleset({
        ...base,
        announcements: {
          ...base.announcements,
          no90MinCards: 9,
          no60MinCards: 10,
        },
      });
      assert.equal(outOfOrder.ok, false);
      if (!outOfOrder.ok) {
        assertHasDiagnostic(
          outOfOrder.diagnostics,
          "INVALID_THRESHOLD_ORDER",
          "announcements.no60MinCards",
        );
      }

      const outOfRange = compileRuleset({
        ...base,
        announcements: {
          ...base.announcements,
          reKontraMinCards: 13,
          schwarzMinCards: 0,
        },
      });
      assert.equal(outOfRange.ok, false);
      if (!outOfRange.ok) {
        assertHasDiagnostic(
          outOfRange.diagnostics,
          "INVALID_RANGE",
          "announcements.reKontraMinCards",
        );
        assertHasDiagnostic(
          outOfRange.diagnostics,
          "INVALID_RANGE",
          "announcements.schwarzMinCards",
        );
      }
    });

    it("rejects invalid clarificationMaxTrick bounds", () => {
      const base40 = makeValid40Spec();
      const tooHigh = compileRuleset({
        ...base40,
        hochzeit: { ...base40.hochzeit, clarificationMaxTrick: 10 },
      });
      assert.equal(tooHigh.ok, false);
      if (!tooHigh.ok) {
        assertHasDiagnostic(
          tooHigh.diagnostics,
          "INVALID_RANGE",
          "hochzeit.clarificationMaxTrick",
        );
      }

      const tooLow = compileRuleset({
        ...base40,
        hochzeit: { ...base40.hochzeit, clarificationMaxTrick: 0 },
      });
      assert.equal(tooLow.ok, false);
      if (!tooLow.ok) {
        assertHasDiagnostic(
          tooLow.diagnostics,
          "INVALID_RANGE",
          "hochzeit.clarificationMaxTrick",
        );
      }
    });

    it("rejects invalid Armut counts when enabled", () => {
      const base = makeValid48Spec();

      const badExchange = compileRuleset({
        ...base,
        armut: {
          ...base.armut,
          enabled: true,
          exchangeCount: 12,
        },
      });
      assert.equal(badExchange.ok, false);
      if (!badExchange.ok) {
        assertHasDiagnostic(
          badExchange.diagnostics,
          "INVALID_RANGE",
          "armut.exchangeCount",
        );
      }

      const badMaxTrumps = compileRuleset({
        ...base,
        armut: {
          ...base.armut,
          enabled: true,
          exchangeCount: 3,
          maxTrumpsToDeclare: 4,
        },
      });
      assert.equal(badMaxTrumps.ok, false);
      if (!badMaxTrumps.ok) {
        assertHasDiagnostic(
          badMaxTrumps.diagnostics,
          "INVALID_RANGE",
          "armut.maxTrumpsToDeclare",
        );
      }
    });

    it("rejects duplicate solo families, duplicate precedence, and missing precedence kinds", () => {
      const base = makeValid48Spec();

      const dupSolo = compileRuleset({
        ...base,
        solos: {
          ...base.solos,
          enabledFamilies: ["clubs", "queens", "clubs"],
        },
      });
      assert.equal(dupSolo.ok, false);
      if (!dupSolo.ok) {
        assertHasDiagnostic(
          dupSolo.diagnostics,
          "DUPLICATE_ENTRY",
          "solos.enabledFamilies[2]",
        );
      }

      const dupPrec = compileRuleset({
        ...base,
        solos: {
          ...base.solos,
          reservationPrecedence: [
            "throw",
            "pflichtsolo",
            "lustsolo",
            "armut",
            "throw",
          ],
        },
      });
      assert.equal(dupPrec.ok, false);
      if (!dupPrec.ok) {
        assertHasDiagnostic(
          dupPrec.diagnostics,
          "DUPLICATE_ENTRY",
          "solos.reservationPrecedence[4]",
        );
      }

      const missingPrec = compileRuleset({
        ...base,
        solos: {
          ...base.solos,
          reservationPrecedence: ["throw", "pflichtsolo", "lustsolo", "armut"],
        },
      });
      assert.equal(missingPrec.ok, false);
      if (!missingPrec.ok) {
        assertHasDiagnostic(
          missingPrec.diagnostics,
          "MISSING_PRECEDENCE_KIND",
          "solos.reservationPrecedence",
        );
      }
    });

    it("rejects invalid schema, id, literals, and missing fields", () => {
      const base = makeValid48Spec();
      const broken = {
        ...base,
        schema: "doko-ruleset-spec-v2",
        id: "Invalid ID!",
        trump: { ...base.trump, normalTrumpSuit: "H" },
        scoring: { ...base.scoring, soloMultiplier: 2 },
        session: undefined,
      };
      const res = compileRuleset(broken);
      assert.equal(res.ok, false);
      if (!res.ok) {
        assertHasDiagnostic(res.diagnostics, "INVALID_SCHEMA", "schema");
        assertHasDiagnostic(res.diagnostics, "INVALID_ID", "id");
        assertHasDiagnostic(
          res.diagnostics,
          "INVALID_LITERAL",
          "trump.normalTrumpSuit",
        );
        assertHasDiagnostic(
          res.diagnostics,
          "INVALID_LITERAL",
          "scoring.soloMultiplier",
        );
        assertHasDiagnostic(res.diagnostics, "MISSING_FIELD", "session");
      }
    });
  });

  describe("deep immutability and compileRulesetOrThrow", () => {
    it("deeply freezes compiled ruleset so mutations throw TypeError", () => {
      const input = makeValid48Spec();
      const compiled = compileRulesetOrThrow(input);

      assert.throws(() => {
        (compiled as { hash: string }).hash =
          "v3h1:00000000000000000000000000000000";
      }, TypeError);

      assert.throws(() => {
        (compiled.spec.solos.enabledFamilies as string[]).push("clubs");
      }, TypeError);

      assert.throws(() => {
        (
          compiled.derived.phases as { povertyEnabled: boolean }
        ).povertyEnabled = false;
      }, TypeError);

      assert.throws(() => {
        (
          compiled.derived.reservationPrecedenceRank as Record<string, number>
        ).throw = 99;
      }, TypeError);

      assert.throws(() => {
        (
          compiled.spec.scoring.specials as { fuchsGefangen: boolean }
        ).fuchsGefangen = false;
      }, TypeError);

      // Mutating caller's input after compilation does not affect compiled output
      (input.solos.enabledFamilies as string[]).pop();
      assert.equal(compiled.spec.solos.enabledFamilies.length, 7);
    });

    it("normalizes -0 to +0 in integer fields so specs and hashes never diverge", () => {
      const withPosZero = compileRulesetOrThrow(
        makeValid48Spec({
          armut: {
            enabled: true,
            maxTrumpsToDeclare: 0,
            exchangeCount: 3,
            mustOfferAllTrumps: true,
            noAcceptanceOutcome: "redeal",
          },
        }),
      );
      const withNegZero = compileRulesetOrThrow(
        makeValid48Spec({
          armut: {
            enabled: true,
            maxTrumpsToDeclare: -0,
            exchangeCount: 3,
            mustOfferAllTrumps: true,
            noAcceptanceOutcome: "redeal",
          },
        }),
      );

      assert.equal(
        Object.is(withNegZero.spec.armut.maxTrumpsToDeclare, 0),
        true,
      );
      assert.equal(withNegZero.hash, withPosZero.hash);
      assert.equal(withNegZero.mechanicsHash, withPosZero.mechanicsHash);
    });

    it("deepFreeze handles cyclic objects and freezes unfrozen children of frozen parents", () => {
      const cyclic: { self?: unknown; nested: { count: number } } = {
        nested: { count: 1 },
      };
      cyclic.self = cyclic;

      const frozenCyclic = deepFreeze(cyclic);
      assert.equal(Object.isFrozen(frozenCyclic), true);
      assert.equal(Object.isFrozen(frozenCyclic.nested), true);

      const child = { mutable: true };
      const preFrozenParent = Object.freeze({ child });
      deepFreeze(preFrozenParent);
      assert.equal(Object.isFrozen(preFrozenParent.child), true);
    });

    it("throws RulesetCompileError with frozen diagnostics on invalid input", () => {
      assert.throws(
        () => compileRulesetOrThrow({ schema: RULESET_SPEC_SCHEMA }),
        (err: unknown) => {
          assert.ok(err instanceof RulesetCompileError);
          assert.ok(err.diagnostics.length > 0);
          assert.equal(Object.isFrozen(err.diagnostics), true);
          return true;
        },
      );
    });
  });
});
