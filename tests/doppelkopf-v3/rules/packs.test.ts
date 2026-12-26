import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { hashCanonicalWithDomain } from "../../../src/lib/doppelkopf/v3/codec";
import {
  ENGINE_MANIFEST_SCHEMA_V3,
  ENGINE_MANIFEST_V3,
  ENGINE_VERSION_V3,
} from "../../../src/lib/doppelkopf/v3/engine/manifest";
import {
  COMPILED_RULESET_SCHEMA,
  compileRulesetOrThrow,
} from "../../../src/lib/doppelkopf/v3/rules";
import {
  PRIMARY_PACKS_V3,
  TURNIER_48_V1,
  TURNIER_48_V1_ID,
  TURNIER_48_V1_SPEC,
  WEBSITE_48_V1,
  WEBSITE_48_V1_ID,
  WEBSITE_48_V1_SPEC,
  getPrimaryPack,
  type PrimaryPackIdV3,
} from "../../../src/lib/doppelkopf/v3/rules/packs";

const PINNED_WEBSITE_48_V1_HASH = "v3h1:773235451bc4c7e467b2c73353895f5d";
const PINNED_WEBSITE_48_V1_MECHANICS_HASH =
  "v3h1:34505daf0bc98973ceddc8f746dfb081";

const PINNED_TURNIER_48_V1_HASH = "v3h1:2b7264df3b01e4da2e382af2fdd2839a";
const PINNED_TURNIER_48_V1_MECHANICS_HASH =
  "v3h1:9305003210b3e35c427592dd65f59381";

const PINNED_ENGINE_MANIFEST_HASH = "v3h1:0dcc15120e7ba96e7bb6bf5f6511318a";

function collectLeafDiffPaths(
  left: unknown,
  right: unknown,
  prefix = "",
): string[] {
  if (Object.is(left, right)) {
    return [];
  }

  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) {
      return [prefix];
    }
    const diffs: string[] = [];
    for (let i = 0; i < left.length; i += 1) {
      diffs.push(...collectLeafDiffPaths(left[i], right[i], `${prefix}[${i}]`));
    }
    return diffs;
  }

  if (
    left !== null &&
    right !== null &&
    typeof left === "object" &&
    typeof right === "object" &&
    !Array.isArray(left) &&
    !Array.isArray(right)
  ) {
    const leftRecord = left as Record<string, unknown>;
    const rightRecord = right as Record<string, unknown>;
    const keys = new Set([
      ...Object.keys(leftRecord),
      ...Object.keys(rightRecord),
    ]);
    const diffs: string[] = [];
    for (const key of [...keys].sort()) {
      const nextPath = prefix ? `${prefix}.${key}` : key;
      diffs.push(
        ...collectLeafDiffPaths(leftRecord[key], rightRecord[key], nextPath),
      );
    }
    return diffs;
  }

  return [prefix];
}

function assertDeeplyFrozen(value: unknown, path = "<root>"): void {
  if (
    value === null ||
    (typeof value !== "object" && typeof value !== "function")
  ) {
    return;
  }
  assert.equal(Object.isFrozen(value), true, `Expected ${path} to be frozen`);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertDeeplyFrozen(value[i], `${path}[${i}]`);
    }
  } else {
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      assertDeeplyFrozen(record[key], `${path}.${key}`);
    }
  }
}

describe("ENG3-013A primary rule packs", () => {
  it("pins deterministic hashes for website-48-v1 and turnier-48-v1", () => {
    assert.equal(WEBSITE_48_V1.id, WEBSITE_48_V1_ID);
    assert.equal(WEBSITE_48_V1.schema, COMPILED_RULESET_SCHEMA);
    assert.equal(WEBSITE_48_V1.hash, PINNED_WEBSITE_48_V1_HASH);
    assert.equal(
      WEBSITE_48_V1.mechanicsHash,
      PINNED_WEBSITE_48_V1_MECHANICS_HASH,
    );

    assert.equal(TURNIER_48_V1.id, TURNIER_48_V1_ID);
    assert.equal(TURNIER_48_V1.schema, COMPILED_RULESET_SCHEMA);
    assert.equal(TURNIER_48_V1.hash, PINNED_TURNIER_48_V1_HASH);
    assert.equal(
      TURNIER_48_V1.mechanicsHash,
      PINNED_TURNIER_48_V1_MECHANICS_HASH,
    );

    assert.notEqual(WEBSITE_48_V1.hash, TURNIER_48_V1.hash);
    assert.notEqual(WEBSITE_48_V1.mechanicsHash, TURNIER_48_V1.mechanicsHash);

    const recompiledWebsite = compileRulesetOrThrow(WEBSITE_48_V1_SPEC);
    const recompiledTurnier = compileRulesetOrThrow(TURNIER_48_V1_SPEC);
    assert.equal(recompiledWebsite.hash, WEBSITE_48_V1.hash);
    assert.equal(recompiledTurnier.hash, TURNIER_48_V1.hash);
  });

  it("differs between website-48-v1 and turnier-48-v1 ONLY on documented DDV Turnierregeln axes", () => {
    const specDiffs = collectLeafDiffPaths(
      WEBSITE_48_V1.spec,
      TURNIER_48_V1.spec,
    );

    assert.deepEqual(specDiffs, [
      "announcements.pflichtansageOnNo90",
      "armut.enabled",
      "hochzeit.findingRule",
      "id",
      "promotions.schweineEnabled",
      "promotions.schweineTiming",
      "redeals.fiveNinesThrow",
      "trump.dulleTieMode",
    ]);

    assert.equal(WEBSITE_48_V1.spec.id, "website-48-v1");
    assert.equal(TURNIER_48_V1.spec.id, "turnier-48-v1");

    assert.equal(WEBSITE_48_V1.spec.armut.enabled, true);
    assert.equal(TURNIER_48_V1.spec.armut.enabled, false);

    assert.equal(
      WEBSITE_48_V1.spec.trump.dulleTieMode,
      "second_wins_except_last_trick",
    );
    assert.equal(TURNIER_48_V1.spec.trump.dulleTieMode, "first_wins");

    assert.equal(WEBSITE_48_V1.spec.promotions.schweineEnabled, true);
    assert.equal(TURNIER_48_V1.spec.promotions.schweineEnabled, false);

    assert.equal(WEBSITE_48_V1.spec.promotions.schweineTiming, "on_first_play");
    assert.equal(TURNIER_48_V1.spec.promotions.schweineTiming, "disabled");

    assert.equal(WEBSITE_48_V1.spec.announcements.pflichtansageOnNo90, true);
    assert.equal(TURNIER_48_V1.spec.announcements.pflichtansageOnNo90, false);

    assert.equal(WEBSITE_48_V1.spec.redeals.fiveNinesThrow, true);
    assert.equal(TURNIER_48_V1.spec.redeals.fiveNinesThrow, false);

    const derivedDiffs = collectLeafDiffPaths(
      WEBSITE_48_V1.derived,
      TURNIER_48_V1.derived,
    );
    assert.deepEqual(derivedDiffs, [
      "phases.povertyEnabled",
      "phases.schweineEnabled",
      "phases.throwEnabled",
      "trumpConfig.dulleTieMode",
      "trumpConfig.schweineEnabled",
    ]);
  });

  it("deeply freezes specs, compiled packs, and registry", () => {
    assertDeeplyFrozen(WEBSITE_48_V1_SPEC, "WEBSITE_48_V1_SPEC");
    assertDeeplyFrozen(TURNIER_48_V1_SPEC, "TURNIER_48_V1_SPEC");
    assertDeeplyFrozen(WEBSITE_48_V1, "WEBSITE_48_V1");
    assertDeeplyFrozen(TURNIER_48_V1, "TURNIER_48_V1");
    assertDeeplyFrozen(PRIMARY_PACKS_V3, "PRIMARY_PACKS_V3");
  });

  it("resolves known primary packs and fails closed on unknown IDs", () => {
    assert.equal(getPrimaryPack(WEBSITE_48_V1_ID), WEBSITE_48_V1);
    assert.equal(getPrimaryPack(TURNIER_48_V1_ID), TURNIER_48_V1);
    assert.deepEqual(Object.keys(PRIMARY_PACKS_V3).sort(), [
      TURNIER_48_V1_ID,
      WEBSITE_48_V1_ID,
    ]);

    const invalidIds = [
      "unknown-pack",
      "private-40-v1",
      "",
      "toString",
      "__proto__",
      "constructor",
    ];
    for (const badId of invalidIds) {
      assert.throws(
        () => getPrimaryPack(badId as PrimaryPackIdV3),
        /Unknown primary ruleset pack id/,
        `Expected getPrimaryPack("${badId}") to throw`,
      );
    }
  });
});

describe("ENG3-013A engine manifest", () => {
  it("exposes schemas, pinned pack entries with derived mechanics, and pinned manifestHash", () => {
    assert.equal(ENGINE_MANIFEST_V3.manifestSchema, ENGINE_MANIFEST_SCHEMA_V3);
    assert.equal(ENGINE_MANIFEST_V3.manifestSchema, "doko-engine-manifest-v3");
    assert.equal(ENGINE_MANIFEST_V3.engineVersion, ENGINE_VERSION_V3);
    assert.equal(ENGINE_MANIFEST_V3.engineVersion, "3.0.0");

    assert.deepEqual(ENGINE_MANIFEST_V3.schemas, {
      engine: "doko-engine-v3",
      replay: "doko-replay-v3",
      observation: "doko-observation-v3",
      action: "doko-action-v3",
      ruleset: "doko-ruleset-v3",
    });

    assert.deepEqual(ENGINE_MANIFEST_V3.packs[WEBSITE_48_V1_ID], {
      id: WEBSITE_48_V1_ID,
      deckSize: 48,
      hash: WEBSITE_48_V1.hash,
      mechanicsHash: WEBSITE_48_V1.mechanicsHash,
      derived: WEBSITE_48_V1.derived,
    });

    assert.deepEqual(ENGINE_MANIFEST_V3.packs[TURNIER_48_V1_ID], {
      id: TURNIER_48_V1_ID,
      deckSize: 48,
      hash: TURNIER_48_V1.hash,
      mechanicsHash: TURNIER_48_V1.mechanicsHash,
      derived: TURNIER_48_V1.derived,
    });

    assert.equal(ENGINE_MANIFEST_V3.manifestHash, PINNED_ENGINE_MANIFEST_HASH);
  });

  it("matches hashCanonicalWithDomain over manifest payload without manifestHash", () => {
    const { manifestHash, ...payloadWithoutHash } = ENGINE_MANIFEST_V3;
    const recomputedHash = hashCanonicalWithDomain(
      "doko-engine-manifest-v3",
      payloadWithoutHash,
    );
    assert.equal(recomputedHash, manifestHash);
    assert.equal(recomputedHash, PINNED_ENGINE_MANIFEST_HASH);
  });

  it("is deeply immutable", () => {
    assertDeeplyFrozen(ENGINE_MANIFEST_V3, "ENGINE_MANIFEST_V3");

    assert.throws(() => {
      (ENGINE_MANIFEST_V3 as { engineVersion: string }).engineVersion = "9.9.9";
    }, TypeError);

    assert.throws(() => {
      (
        ENGINE_MANIFEST_V3.packs[WEBSITE_48_V1_ID].derived.phases as {
          schweineEnabled: boolean;
        }
      ).schweineEnabled = false;
    }, TypeError);
  });
});
