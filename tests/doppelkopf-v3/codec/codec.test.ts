import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  CANONICAL_HASH_PREFIX,
  CanonicalCodecError,
  assertKnownSchema,
  canonicalSortActions,
  canonicalSortCards,
  canonicalSortStrings,
  canonicalUniqueSortedStrings,
  compareCardIds,
  compareCodeUnits,
  encodeCanonicalBytes,
  encodeCanonicalJson,
  hashCanonical,
  hashCanonicalWithDomain,
  hashUtf8Bytes,
} from "../../../src/lib/doppelkopf/v3/codec";

const HASH_PATTERN = /^v3h1:[0-9a-f]{32}$/;

function hexHammingDistance(hashA: string, hashB: string): number {
  const hexA = hashA.slice(CANONICAL_HASH_PREFIX.length);
  const hexB = hashB.slice(CANONICAL_HASH_PREFIX.length);
  assert.equal(hexA.length, 32);
  assert.equal(hexB.length, 32);

  let diffBits = 0;
  for (let i = 0; i < 32; i += 1) {
    let xor = Number.parseInt(hexA[i]!, 16) ^ Number.parseInt(hexB[i]!, 16);
    while (xor !== 0) {
      diffBits += xor & 1;
      xor >>>= 1;
    }
  }
  return diffBits;
}

describe("ENG3-002 Canonical JSON & Bytes", () => {
  test("encodes primitives, arrays, and plain objects canonically", () => {
    assert.equal(encodeCanonicalJson(null), "null");
    assert.equal(encodeCanonicalJson(true), "true");
    assert.equal(encodeCanonicalJson(false), "false");
    assert.equal(encodeCanonicalJson(0), "0");
    assert.equal(encodeCanonicalJson(42), "42");
    assert.equal(encodeCanonicalJson(-3.5), "-3.5");
    assert.equal(encodeCanonicalJson("doko"), '"doko"');
    assert.equal(encodeCanonicalJson([3, 1, 2]), "[3,1,2]");
    assert.equal(
      encodeCanonicalJson({ z: 1, a: 2, M: 3 }),
      '{"M":3,"a":2,"z":1}',
    );
  });

  test("normalizes -0 to 0 at top-level, in arrays, and in objects", () => {
    assert.equal(encodeCanonicalJson(-0), "0");
    assert.equal(encodeCanonicalJson([-0, 0]), "[0,0]");
    assert.equal(encodeCanonicalJson({ a: -0, b: 0 }), '{"a":0,"b":0}');
    assert.deepEqual(encodeCanonicalBytes(-0), encodeCanonicalBytes(0));
    assert.equal(hashCanonical(-0), hashCanonical(0));
    assert.equal(hashCanonical({ score: -0 }), hashCanonical({ score: 0 }));
  });

  test("supports null-prototype plain objects identically to Object.prototype objects", () => {
    const nullProto = Object.create(null) as Record<string, unknown>;
    nullProto.b = 2;
    nullProto.a = 1;

    assert.equal(encodeCanonicalJson(nullProto), '{"a":1,"b":2}');
    assert.equal(hashCanonical(nullProto), hashCanonical({ a: 1, b: 2 }));
  });

  test("allows shared non-cyclic references (DAGs)", () => {
    const shared = { card: "CQ", copy: 0 };
    const dag = { left: shared, right: shared };
    assert.equal(
      encodeCanonicalJson(dag),
      '{"left":{"card":"CQ","copy":0},"right":{"card":"CQ","copy":0}}',
    );
  });

  test("handles UTF-8, German umlauts, surrogate pairs, and combining marks deterministically", () => {
    const sample = {
      umlaut: "Kreuz-Dame äöüß",
      emoji: "🃏🂡",
      nfc: "\u00e9",
      nfd: "e\u0301",
    };

    const json = encodeCanonicalJson(sample);
    assert.equal(
      json,
      '{"emoji":"🃏🂡","nfc":"é","nfd":"e\u0301","umlaut":"Kreuz-Dame äöüß"}',
    );

    const bytes = encodeCanonicalBytes(sample);
    assert.deepEqual(bytes, new TextEncoder().encode(json));

    // NFC and NFD are distinct code-unit sequences and must NOT collapse silently.
    assert.notEqual(
      encodeCanonicalJson("\u00e9"),
      encodeCanonicalJson("e\u0301"),
    );
    assert.notEqual(hashCanonical("\u00e9"), hashCanonical("e\u0301"));

    // Surrogate pair vs BMP key ordering uses UTF-16 code unit order.
    const unicodeKeys = {
      "\uFF00": 1,
      "🃏": 2, // U+1F0CF -> surrogate pair \uD83C\uDCCF (< \uFF00 in UTF-16)
      a: 3,
      Z: 4,
    };
    assert.equal(
      encodeCanonicalJson(unicodeKeys),
      '{"Z":4,"a":3,"🃏":2,"＀":1}',
    );
  });

  test("golden byte and hash fixtures stay stable", () => {
    const fixture = {
      schema: "doko-engine-v3",
      dealer: 0,
      seed: 123456789,
      hand: ["CA#0", "CQ#1", "HT#0", "D9#1"],
      flags: { armut: true, schweine: false },
    };

    const expectedJson =
      '{"dealer":0,"flags":{"armut":true,"schweine":false},"hand":["CA#0","CQ#1","HT#0","D9#1"],"schema":"doko-engine-v3","seed":123456789}';
    assert.equal(encodeCanonicalJson(fixture), expectedJson);
    assert.deepEqual(
      encodeCanonicalBytes(fixture),
      new TextEncoder().encode(expectedJson),
    );

    const emptyHash = hashUtf8Bytes(new Uint8Array(0));
    const fixtureHash = hashCanonical(fixture);
    const domainHash = hashCanonicalWithDomain("doko:state", fixture);

    assert.match(emptyHash, HASH_PATTERN);
    assert.match(fixtureHash, HASH_PATTERN);
    assert.match(domainHash, HASH_PATTERN);

    assert.equal(emptyHash, "v3h1:79fbf3b9be6671da203a2af128622a15");
    assert.equal(fixtureHash, "v3h1:71c77ec9ddec0d8fc3c559ed7bc68f97");
    assert.equal(domainHash, "v3h1:fa191755b22e67b7111f34a96473ceb0");
  });
});

describe("ENG3-002 Metamorphic & Sensitivity Properties", () => {
  test("shuffled object keys produce identical bytes and hashes", () => {
    const a = {
      z: { c: 3, b: 2, a: 1 },
      a: [{ y: true, x: false }, { k: "v" }],
      m: 0,
    };
    const b = {
      m: -0,
      a: [{ x: false, y: true }, { k: "v" }],
      z: { a: 1, c: 3, b: 2 },
    };

    assert.equal(encodeCanonicalJson(a), encodeCanonicalJson(b));
    assert.deepEqual(encodeCanonicalBytes(a), encodeCanonicalBytes(b));
    assert.equal(hashCanonical(a), hashCanonical(b));
    assert.equal(
      hashCanonicalWithDomain("state", a),
      hashCanonicalWithDomain("state", b),
    );
  });

  test("shuffled set-like collections canonicalize to identical hashes", () => {
    const cardsA = canonicalSortCards(["D9#1", "CA#0", "CQ#1", "HT#0", "CA#1"]);
    const cardsB = canonicalSortCards(["CA#1", "HT#0", "D9#1", "CQ#1", "CA#0"]);
    assert.deepEqual(cardsA, cardsB);
    assert.equal(hashCanonical(cardsA), hashCanonical(cardsB));

    const tagsA = canonicalUniqueSortedStrings([
      "re",
      "no_90",
      "re",
      "schweine",
    ]);
    const tagsB = canonicalUniqueSortedStrings([
      "schweine",
      "no_90",
      "re",
      "no_90",
    ]);
    assert.deepEqual(tagsA, tagsB);
    assert.equal(hashCanonical(tagsA), hashCanonical(tagsB));
  });

  test("decision-relevant mutations always change the hash", () => {
    const base = {
      phase: "play",
      actor: 1,
      trick: ["CA#0", "CK#1"],
      announcements: ["re"],
      score: 120,
      resolved: false,
    };
    const baseHash = hashCanonical(base);

    const mutations = [
      { ...base, phase: "reservations" },
      { ...base, actor: 2 },
      { ...base, trick: ["CK#1", "CA#0"] },
      { ...base, trick: ["CA#0", "CK#0"] },
      { ...base, announcements: ["re", "no_90"] },
      { ...base, score: 121 },
      { ...base, resolved: true },
    ];

    for (const mutated of mutations) {
      assert.notEqual(hashCanonical(mutated), baseHash);
    }
  });

  test("domain separation prevents cross-domain and framing collisions", () => {
    const payload = { a: 1 };
    assert.notEqual(
      hashCanonicalWithDomain("state", payload),
      hashCanonical(payload),
    );
    assert.notEqual(
      hashCanonicalWithDomain("state", payload),
      hashCanonicalWithDomain("replay", payload),
    );
    assert.notEqual(
      hashCanonicalWithDomain("a:b", "c"),
      hashCanonicalWithDomain("a", "b:c"),
    );
    assert.notEqual(
      hashCanonicalWithDomain("a\x00b", "c"),
      hashCanonicalWithDomain("a", "b\x00c"),
    );

    assert.throws(
      () => hashCanonicalWithDomain("", payload),
      (err: unknown) =>
        err instanceof CanonicalCodecError && err.code === "INVALID_DOMAIN",
    );
  });

  test("single-bit mutations avalanche across all 128 bits and all tail lengths 0..32 hash cleanly", () => {
    const seen = new Set<string>();
    for (let len = 0; len <= 32; len += 1) {
      const buf = new Uint8Array(len);
      for (let i = 0; i < len; i += 1) {
        buf[i] = (i * 31 + 7) & 0xff;
      }
      const h = hashUtf8Bytes(buf);
      assert.match(h, HASH_PATTERN);
      assert.equal(seen.has(h), false, `unexpected collision at length ${len}`);
      seen.add(h);
    }

    const base = new TextEncoder().encode(
      '{"actor":0,"cards":["CA#0","CQ#1","HT#0","D9#1"],"seed":42}',
    );
    const baseHash = hashUtf8Bytes(base);

    let totalDiffBits = 0;
    const trials = 16;
    for (let i = 0; i < trials; i += 1) {
      const flipped = new Uint8Array(base);
      const byteIndex = Math.floor((i * base.length) / trials);
      flipped[byteIndex] = flipped[byteIndex]! ^ (1 << (i % 8));
      const flippedHash = hashUtf8Bytes(flipped);
      const dist = hexHammingDistance(baseHash, flippedHash);
      assert.ok(dist >= 32, `weak avalanche (${dist} bits) at trial ${i}`);
      totalDiffBits += dist;
    }

    const meanBits = totalDiffBits / trials;
    assert.ok(
      meanBits >= 48 && meanBits <= 80,
      `expected ~64 flipped bits on average, got ${meanBits}`,
    );
  });
});

describe("ENG3-002 Malformed-Value Rejection", () => {
  function expectCodecError(fn: () => unknown, expectedCode: string): void {
    assert.throws(
      fn,
      (err: unknown) =>
        err instanceof CanonicalCodecError && err.code === expectedCode,
    );
  }

  test("rejects accessor properties without invoking them", () => {
    const read = () => {
      throw new Error("getter must not run");
    };
    const object = Object.defineProperty({}, "card", {
      enumerable: true,
      get: read,
    });
    const array = Object.defineProperty(["CA"], "0", { get: read });
    expectCodecError(() => encodeCanonicalJson(object), "UNSUPPORTED_TYPE");
    expectCodecError(() => encodeCanonicalJson(array), "UNSUPPORTED_TYPE");
  });

  test("rejects undefined at top level, in arrays, sparse holes, and object properties", () => {
    expectCodecError(() => encodeCanonicalJson(undefined), "UNDEFINED_VALUE");
    expectCodecError(
      () => encodeCanonicalJson([1, undefined, 3]),
      "UNDEFINED_VALUE",
    );
    const sparse = [1, , 3];
    expectCodecError(() => encodeCanonicalJson(sparse), "UNDEFINED_VALUE");
    expectCodecError(
      () => encodeCanonicalJson({ a: 1, b: undefined }),
      "UNDEFINED_VALUE",
    );
    expectCodecError(
      () => hashCanonical({ nested: { x: undefined } }),
      "UNDEFINED_VALUE",
    );
  });

  test("rejects non-finite numbers", () => {
    expectCodecError(
      () => encodeCanonicalJson(Number.NaN),
      "NON_FINITE_NUMBER",
    );
    expectCodecError(
      () => encodeCanonicalJson(Number.POSITIVE_INFINITY),
      "NON_FINITE_NUMBER",
    );
    expectCodecError(
      () => encodeCanonicalJson(Number.NEGATIVE_INFINITY),
      "NON_FINITE_NUMBER",
    );
    expectCodecError(
      () => encodeCanonicalJson({ score: Number.NaN }),
      "NON_FINITE_NUMBER",
    );
  });

  test("rejects functions, symbols, bigint, and enumerable symbol keys", () => {
    expectCodecError(() => encodeCanonicalJson(() => 1), "UNSUPPORTED_TYPE");
    expectCodecError(
      () => encodeCanonicalJson(Symbol("x")),
      "UNSUPPORTED_TYPE",
    );
    expectCodecError(() => encodeCanonicalJson(42n), "UNSUPPORTED_TYPE");
    expectCodecError(
      () => encodeCanonicalJson({ fn: () => "no" }),
      "UNSUPPORTED_TYPE",
    );

    const withSymbolKey: Record<PropertyKey, unknown> = { a: 1 };
    withSymbolKey[Symbol("secret")] = 2;
    expectCodecError(
      () => encodeCanonicalJson(withSymbolKey),
      "UNSUPPORTED_TYPE",
    );
  });

  test("rejects circular references in objects and arrays", () => {
    const self: Record<string, unknown> = { a: 1 };
    self.self = self;
    expectCodecError(() => encodeCanonicalJson(self), "CIRCULAR_REFERENCE");

    const a: Record<string, unknown> = {};
    const b: Record<string, unknown> = { a };
    a.b = b;
    expectCodecError(() => encodeCanonicalJson(a), "CIRCULAR_REFERENCE");

    const arr: unknown[] = [1];
    arr.push(arr);
    expectCodecError(() => encodeCanonicalJson(arr), "CIRCULAR_REFERENCE");
  });

  test("rejects non-plain objects", () => {
    class CustomBox {
      readonly value = 1;
    }
    class SubArray extends Array<number> {}

    const invalidObjects: unknown[] = [
      new Map([["a", 1]]),
      new Set([1, 2]),
      new Date("2026-01-01T00:00:00.000Z"),
      /abc/,
      new Uint8Array([1, 2, 3]),
      new Error("boom"),
      new CustomBox(),
      new SubArray(1, 2),
      new Number(1),
      new String("x"),
      new Boolean(true),
    ];

    for (const candidate of invalidObjects) {
      expectCodecError(
        () => encodeCanonicalJson(candidate),
        "NON_PLAIN_OBJECT",
      );
    }
  });
});

describe("ENG3-002 Ordering & Schema Helpers", () => {
  test("compareCodeUnits and string sorters are locale-independent and immutable", () => {
    assert.equal(compareCodeUnits("B", "a"), -1);
    assert.equal(compareCodeUnits("a", "a"), 0);
    assert.equal(compareCodeUnits("ä", "z"), 1);

    const input = ["b", "A", "a", "B", "a"];
    const sorted = canonicalSortStrings(input);
    assert.deepEqual(sorted, ["A", "B", "a", "a", "b"]);
    assert.deepEqual(input, ["b", "A", "a", "B", "a"]);

    const unique = canonicalUniqueSortedStrings(input);
    assert.deepEqual(unique, ["A", "B", "a", "b"]);
  });

  test("canonicalSortCards orders canonical types and physical IDs deterministically", () => {
    const canonical = ["D9", "CA", "HT", "CQ", "SA", "CJ", "CK", "C9", "CT"];
    assert.deepEqual(canonicalSortCards(canonical), [
      "CA",
      "CT",
      "CK",
      "CQ",
      "CJ",
      "C9",
      "SA",
      "HT",
      "D9",
    ]);

    const physical = ["D9#1", "CA#1", "CA#0", "CQ#0", "D9#0", "HT#1", "CA"];
    const originalCopy = [...physical];
    assert.deepEqual(canonicalSortCards(physical), [
      "CA",
      "CA#0",
      "CA#1",
      "CQ#0",
      "HT#1",
      "D9#0",
      "D9#1",
    ]);
    assert.deepEqual(physical, originalCopy);

    // Non-standard strings sort after standard cards by UTF-16 code units.
    assert.equal(compareCardIds("D9#1", "UNKNOWN"), -1);
    assert.deepEqual(canonicalSortCards(["ZZ", "AA", "D9", "CA#0"]), [
      "CA#0",
      "D9",
      "AA",
      "ZZ",
    ]);
  });

  test("canonicalSortActions sorts by actionId without mutating input", () => {
    const actions = [
      { actionId: "play:HT", action: { type: "play_card", card: "HT" } },
      {
        actionId: "announce:re",
        action: { type: "announce", announcement: "re" },
      },
      { actionId: "play:CA", action: { type: "play_card", card: "CA" } },
    ];
    const snapshot = [...actions];

    const sorted = canonicalSortActions(actions);
    assert.deepEqual(
      sorted.map((a) => a.actionId),
      ["announce:re", "play:CA", "play:HT"],
    );
    assert.deepEqual(actions, snapshot);
  });

  test("assertKnownSchema accepts valid schemas and fails closed on unknown values", () => {
    const allowed = ["doko-engine-v3", "doko-replay-v3"] as const;

    const valid: unknown = "doko-engine-v3";
    assertKnownSchema(valid, allowed);
    const narrowed: "doko-engine-v3" | "doko-replay-v3" = valid;
    assert.equal(narrowed, "doko-engine-v3");

    for (const bad of ["doko-engine-v2", "", null, undefined, 3, {}]) {
      assert.throws(
        () => assertKnownSchema(bad, allowed),
        (err: unknown) =>
          err instanceof CanonicalCodecError && err.code === "UNKNOWN_SCHEMA",
      );
    }

    assert.throws(
      () => assertKnownSchema("doko-engine-v3", []),
      (err: unknown) =>
        err instanceof CanonicalCodecError && err.code === "UNKNOWN_SCHEMA",
    );
  });
});
