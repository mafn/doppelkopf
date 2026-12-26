import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import {
  DECK_SIZES,
  PRNG_ALGORITHM_V3,
  PRNG_STREAMS,
  SEATS,
  absoluteSeat,
  cardTypeOf,
  createDeck,
  createPrng,
  dealHands,
  isCardTypeId,
  isPhysicalCardId,
  isPrngStream,
  nextSeat,
  openingSeatForDealer,
  parseCardTypeId,
  parsePhysicalCardId,
  relativeSeat,
  restorePrng,
  seatOrderFrom,
  type PhysicalCardId,
  type PrngDescriptorV3,
} from "../../../src/lib/doppelkopf/v3/prng/index";
import { createDealFromExplicitHands } from "../../../src/lib/doppelkopf/v3/testkit/index";
import type {
  RelativeSeat,
  Seat,
} from "../../../src/lib/doppelkopf/v3/engine/contracts/core";

describe("ENG3-003: Portable PRNG, Decks, and Deal", () => {
  describe("Golden seed fixtures", () => {
    it("reproduces exact 48-card deal and final PRNG state for seed 42", () => {
      const result = dealHands({ seed: 42, dealer: 0, deckSize: 48 });

      assert.deepEqual(result, {
        hands: {
          0: [
            "SQ#0",
            "DA#1",
            "HQ#1",
            "DA#0",
            "CJ#0",
            "SK#0",
            "S9#0",
            "CT#0",
            "HA#1",
            "CK#1",
            "DJ#1",
            "DK#0",
          ],
          1: [
            "DQ#1",
            "S9#1",
            "HK#0",
            "HT#1",
            "CQ#0",
            "CT#1",
            "ST#0",
            "CK#0",
            "DT#1",
            "DT#0",
            "C9#1",
            "HA#0",
          ],
          2: [
            "DK#1",
            "ST#1",
            "CA#1",
            "HT#0",
            "HJ#0",
            "SJ#0",
            "CQ#1",
            "DJ#0",
            "H9#0",
            "H9#1",
            "C9#0",
            "D9#1",
          ],
          3: [
            "DQ#0",
            "SA#0",
            "SQ#1",
            "HQ#0",
            "SJ#1",
            "HJ#1",
            "SA#1",
            "HK#1",
            "CJ#1",
            "SK#1",
            "CA#0",
            "D9#0",
          ],
        },
        dealer: 0,
        openingSeat: 1,
        deckSize: 48,
        finalPrng: {
          algorithm: "sfc32-v1",
          seed: 42,
          stream: "deal",
          state: [3364200432, 1688336011, 1708948782, 1067441814],
        },
      });
    });

    it("reproduces exact 40-card deal and final PRNG state for seed 1337", () => {
      const result = dealHands({ seed: 1337, dealer: 2, deckSize: 40 });

      assert.deepEqual(result, {
        hands: {
          0: [
            "SQ#1",
            "SK#0",
            "CK#0",
            "ST#1",
            "DA#1",
            "DQ#1",
            "SJ#1",
            "HA#1",
            "HJ#1",
            "DK#0",
          ],
          1: [
            "HK#0",
            "HA#0",
            "SQ#0",
            "DJ#1",
            "CK#1",
            "CT#0",
            "DQ#0",
            "DT#1",
            "SJ#0",
            "SA#0",
          ],
          2: [
            "CA#1",
            "DK#1",
            "CT#1",
            "ST#0",
            "HK#1",
            "DJ#0",
            "CA#0",
            "CJ#1",
            "DT#0",
            "SK#1",
          ],
          3: [
            "CJ#0",
            "DA#0",
            "HJ#0",
            "CQ#0",
            "HT#1",
            "HT#0",
            "CQ#1",
            "SA#1",
            "HQ#0",
            "HQ#1",
          ],
        },
        dealer: 2,
        openingSeat: 3,
        deckSize: 40,
        finalPrng: {
          algorithm: "sfc32-v1",
          seed: 1337,
          stream: "deal",
          state: [3350631529, 72678659, 2209963520, 2137210624],
        },
      });
    });
  });

  describe("PortablePrng snapshot, restore, and stream separation", () => {
    it("restored PRNG reproduces identical sequence across all methods", () => {
      const prng = createPrng(987654321, "policy");
      for (let i = 0; i < 25; i += 1) {
        prng.nextUint32();
      }

      const snap = prng.snapshot();
      const restored = restorePrng(JSON.parse(JSON.stringify(snap)));

      assert.equal(snap.algorithm, PRNG_ALGORITHM_V3);
      assert.equal(snap.seed, 987654321);
      assert.equal(snap.stream, "policy");
      assert.equal(snap.state.length, 4);

      for (let i = 0; i < 50; i += 1) {
        assert.equal(restored.nextUint32(), prng.nextUint32());
      }
      for (let i = 0; i < 20; i += 1) {
        const f1 = prng.nextFloat();
        const f2 = restored.nextFloat();
        assert.equal(f2, f1);
        assert.ok(f1 >= 0 && f1 < 1);
      }
      for (let i = 0; i < 20; i += 1) {
        assert.equal(restored.nextInt(17), prng.nextInt(17));
      }

      const items = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
      assert.deepEqual(restored.shuffle(items), prng.shuffle(items));
      assert.deepEqual(restored.snapshot(), prng.snapshot());
    });

    it("separates deal, policy, world_sampling, and rollout streams for the same seed", () => {
      const seed = 2026;
      const sequences = new Map<string, number[]>();

      for (const stream of PRNG_STREAMS) {
        assert.equal(isPrngStream(stream), true);
        const prng = createPrng(seed, stream);
        const values = Array.from({ length: 16 }, () => prng.nextUint32());
        sequences.set(stream, values);
      }

      const streams = [...PRNG_STREAMS];
      for (let i = 0; i < streams.length; i += 1) {
        for (let j = i + 1; j < streams.length; j += 1) {
          const seqA = sequences.get(streams[i]!)!;
          const seqB = sequences.get(streams[j]!)!;
          assert.notDeepEqual(
            seqA,
            seqB,
            `Streams ${streams[i]} and ${streams[j]} must not collide`,
          );
          assert.notEqual(
            seqA[0],
            seqB[0],
            `First sample of ${streams[i]} and ${streams[j]} should differ`,
          );
        }
      }
    });

    it("fork derives deterministic, independent child streams", () => {
      const parentA = createPrng(77, "deal");
      const parentB = createPrng(77, "deal");

      const childA1 = parentA.fork("rollout");
      const childA2 = parentA.fork("rollout");
      const childB1 = parentB.fork("rollout");
      const childB2 = parentB.fork("rollout");

      const seqA1 = Array.from({ length: 10 }, () => childA1.nextUint32());
      const seqA2 = Array.from({ length: 10 }, () => childA2.nextUint32());
      const seqB1 = Array.from({ length: 10 }, () => childB1.nextUint32());
      const seqB2 = Array.from({ length: 10 }, () => childB2.nextUint32());

      assert.deepEqual(seqA1, seqB1);
      assert.deepEqual(seqA2, seqB2);
      assert.notDeepEqual(seqA1, seqA2);
      assert.equal(childA1.stream, "rollout");
    });

    it("rejects malformed descriptors and seeds", () => {
      const valid = createPrng(1, "deal").snapshot();

      assert.throws(() => createPrng(1.5, "deal"), RangeError);
      assert.throws(() => createPrng(Number.NaN, "deal"), RangeError);
      assert.throws(() => createPrng(0x100000000, "deal"), RangeError);
      assert.throws(
        () => createPrng(1, "unknown" as unknown as "deal"),
        RangeError,
      );

      assert.throws(
        () =>
          restorePrng({
            ...valid,
            algorithm: "xorshift32" as unknown as "sfc32-v1",
          }),
        RangeError,
      );
      assert.throws(
        () =>
          restorePrng({
            ...valid,
            stream: "invalid" as unknown as "deal",
          }),
        RangeError,
      );
      assert.throws(() => restorePrng({ ...valid, seed: -1 }), RangeError);
      assert.throws(
        () =>
          restorePrng({
            ...valid,
            state: [1, 2, 3] as unknown as readonly [
              number,
              number,
              number,
              number,
            ],
          }),
        RangeError,
      );
      assert.throws(
        () =>
          restorePrng({
            ...valid,
            state: [1, 2, 3, 0x100000000] as unknown as readonly [
              number,
              number,
              number,
              number,
            ],
          }),
        RangeError,
      );
      assert.throws(
        () => restorePrng(null as unknown as PrngDescriptorV3),
        TypeError,
      );
    });
  });

  describe("nextInt bounds validation and distribution sanity", () => {
    it("validates maxExclusive bounds strictly", () => {
      const prng = createPrng(123, "world_sampling");

      assert.equal(prng.nextInt(1), 0);
      const fullRange = prng.nextInt(0x100000000);
      assert.ok(
        Number.isInteger(fullRange) &&
          fullRange >= 0 &&
          fullRange <= 0xffffffff,
      );

      for (const bad of [
        0,
        -1,
        -100,
        1.5,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        0x100000001,
      ]) {
        assert.throws(() => prng.nextInt(bad), RangeError);
      }
    });

    it("produces approximately uniform distribution for non-power-of-two bounds", () => {
      const prng = createPrng(314159, "rollout");
      const buckets = 13;
      const samples = 65_000;
      const counts = new Array<number>(buckets).fill(0);

      for (let i = 0; i < samples; i += 1) {
        const value = prng.nextInt(buckets);
        assert.ok(value >= 0 && value < buckets);
        counts[value] = counts[value]! + 1;
      }

      const expected = samples / buckets; // 5000 per bucket
      let chiSquare = 0;
      for (const count of counts) {
        const diff = count - expected;
        chiSquare += (diff * diff) / expected;
      }

      // For df = 12, critical value at p = 0.001 is ~32.91
      assert.ok(
        chiSquare < 33,
        `Chi-square statistic ${chiSquare.toFixed(2)} exceeded uniformity threshold`,
      );
    });

    it("shuffle does not mutate input array", () => {
      const prng = createPrng(55, "deal");
      const original = [1, 2, 3, 4, 5, 6, 7, 8];
      const snapshot = original.slice();
      const shuffled = prng.shuffle(original);

      assert.deepEqual(original, snapshot);
      assert.notEqual(shuffled, original);
      assert.deepEqual(
        shuffled.slice().sort((a, b) => a - b),
        original,
      );
      assert.deepEqual(prng.shuffle([]), []);
      assert.deepEqual(prng.shuffle(["only"]), ["only"]);
    });
  });

  describe("Canonical card IDs and decks", () => {
    it("creates canonical 48-card and 40-card decks", () => {
      assert.deepEqual(DECK_SIZES, [40, 48]);

      const deck48 = createDeck(48);
      assert.equal(deck48.length, 48);
      assert.equal(new Set(deck48).size, 48);
      assert.equal(deck48[0], "CA#0");
      assert.equal(deck48[1], "CA#1");
      assert.equal(deck48[deck48.length - 1], "D9#1");

      const deck40 = createDeck(40);
      assert.equal(deck40.length, 40);
      assert.equal(new Set(deck40).size, 40);
      for (const card of deck40) {
        const parsed = parsePhysicalCardId(card);
        assert.notEqual(parsed.rank, "9");
      }

      assert.throws(() => createDeck(32 as unknown as 40), RangeError);
    });

    it("parses and validates CardTypeId and PhysicalCardId", () => {
      assert.equal(isCardTypeId("HA"), true);
      assert.equal(isCardTypeId("CQ"), true);
      assert.equal(isCardTypeId("HT"), true);
      assert.equal(isCardTypeId("D9"), true);
      assert.equal(isCardTypeId("H10"), false);
      assert.equal(isCardTypeId("HA#0"), false);
      assert.equal(isCardTypeId("XA"), false);

      assert.deepEqual(parseCardTypeId("HT"), {
        suit: "H",
        rank: "T",
        cardType: "HT",
      });
      assert.throws(() => parseCardTypeId("ZZ"), RangeError);

      assert.equal(isPhysicalCardId("HA#0"), true);
      assert.equal(isPhysicalCardId("D9#1"), true);
      assert.equal(isPhysicalCardId("HA#2"), false);
      assert.equal(isPhysicalCardId("HA"), false);
      assert.equal(isPhysicalCardId("HA-0"), false);

      assert.deepEqual(parsePhysicalCardId("CQ#1"), {
        suit: "C",
        rank: "Q",
        cardType: "CQ",
        copy: 1,
      });
      assert.equal(cardTypeOf("CQ#1"), "CQ");
      assert.throws(() => parsePhysicalCardId("CQ#2"), RangeError);
    });
  });

  describe("Large deterministic seed sweep", () => {
    it("maintains deck invariants across 500 seeds for 48-card and 40-card deals", () => {
      const deck48Set = new Set<string>(createDeck(48));
      const deck40Set = new Set<string>(createDeck(40));

      for (let seed = 0; seed < 500; seed += 1) {
        const dealer = (seed % 4) as Seat;

        const deal48 = dealHands({ seed, dealer, deckSize: 48 });
        assert.equal(deal48.dealer, dealer);
        assert.equal(deal48.openingSeat, ((dealer + 1) % 4) as Seat);
        assert.equal(deal48.deckSize, 48);

        const seen48 = new Set<string>();
        for (const seat of SEATS) {
          assert.equal(deal48.hands[seat].length, 12);
          for (const card of deal48.hands[seat]) {
            assert.equal(seen48.has(card), false);
            assert.equal(deck48Set.has(card), true);
            seen48.add(card);
          }
        }
        assert.equal(seen48.size, 48);

        const deal40 = dealHands({ seed, dealer, deckSize: 40 });
        assert.equal(deal40.dealer, dealer);
        assert.equal(deal40.openingSeat, ((dealer + 1) % 4) as Seat);
        assert.equal(deal40.deckSize, 40);

        const seen40 = new Set<string>();
        for (const seat of SEATS) {
          assert.equal(deal40.hands[seat].length, 10);
          for (const card of deal40.hands[seat]) {
            assert.equal(seen40.has(card), false);
            assert.equal(deck40Set.has(card), true);
            assert.notEqual(parsePhysicalCardId(card).rank, "9");
            seen40.add(card);
          }
        }
        assert.equal(seen40.size, 40);
      }
    });
  });

  describe("Explicit hand deal construction and validation", () => {
    it("accepts valid explicit hands and isolates from caller mutations", () => {
      const base = dealHands({ seed: 99, dealer: 1, deckSize: 48 });
      const mutableHands: Record<Seat, PhysicalCardId[]> = {
        0: [...base.hands[0]],
        1: [...base.hands[1]],
        2: [...base.hands[2]],
        3: [...base.hands[3]],
      };

      const explicit = createDealFromExplicitHands({
        hands: mutableHands,
        dealer: 1,
        deckSize: 48,
        seed: 7,
      });

      mutableHands[0].pop();
      assert.equal(explicit.hands[0].length, 12);
      assert.equal(explicit.openingSeat, 2);
      assert.equal(explicit.finalPrng.seed, 7);
    });

    it("rejects duplicate physical cards", () => {
      const base = dealHands({ seed: 10, dealer: 0, deckSize: 48 });
      const dupHands = {
        0: [...base.hands[0]],
        1: [...base.hands[1]],
        2: [...base.hands[2]],
        3: [...base.hands[3]],
      };
      dupHands[1][0] = dupHands[0][0]!;

      assert.throws(
        () =>
          createDealFromExplicitHands({
            hands: dupHands,
            dealer: 0,
            deckSize: 48,
          }),
        /Duplicate physical card/,
      );
    });

    it("rejects wrong hand counts and missing cards", () => {
      const base = dealHands({ seed: 11, dealer: 0, deckSize: 48 });
      const shortHands = {
        0: base.hands[0].slice(0, 11),
        1: [...base.hands[1]],
        2: [...base.hands[2]],
        3: [...base.hands[3]],
      };

      assert.throws(
        () =>
          createDealFromExplicitHands({
            hands: shortHands,
            dealer: 0,
            deckSize: 48,
          }),
        /expected 12/,
      );
    });

    it("rejects 9s in a 40-card deck", () => {
      const base = dealHands({ seed: 12, dealer: 0, deckSize: 40 });
      const bad40 = {
        0: [...base.hands[0]],
        1: [...base.hands[1]],
        2: [...base.hands[2]],
        3: [...base.hands[3]],
      };
      bad40[0][0] = "C9#0";

      assert.throws(
        () =>
          createDealFromExplicitHands({
            hands: bad40,
            dealer: 0,
            deckSize: 40,
          }),
        /not allowed in a 40-card deck/,
      );
    });

    it("rejects invalid card IDs", () => {
      const base = dealHands({ seed: 13, dealer: 0, deckSize: 40 });
      const badId = {
        0: [...base.hands[0]],
        1: [...base.hands[1]],
        2: [...base.hands[2]],
        3: [...base.hands[3]],
      };
      badId[2][3] = "HA" as PhysicalCardId;

      assert.throws(
        () =>
          createDealFromExplicitHands({
            hands: badId,
            dealer: 0,
            deckSize: 40,
          }),
        /Invalid physical card ID/,
      );
    });
  });

  describe("Seat rotation and relative-seat helpers", () => {
    it("round-trips relativeSeat and absoluteSeat for all seat pairs", () => {
      for (const actor of SEATS) {
        assert.equal(nextSeat(actor), ((actor + 1) % 4) as Seat);
        assert.equal(openingSeatForDealer(actor), ((actor + 1) % 4) as Seat);

        const order = seatOrderFrom(actor);
        assert.equal(order.length, 4);
        assert.equal(order[0], actor);
        assert.equal(new Set(order).size, 4);

        for (const target of SEATS) {
          const rel = relativeSeat(actor, target);
          assert.equal(absoluteSeat(actor, rel), target);
        }
        for (const rel of SEATS as readonly RelativeSeat[]) {
          const abs = absoluteSeat(actor, rel);
          assert.equal(relativeSeat(actor, abs), rel);
        }
      }

      assert.throws(() => nextSeat(4 as unknown as Seat), RangeError);
      assert.throws(
        () => openingSeatForDealer(-1 as unknown as Seat),
        RangeError,
      );
    });
  });

  describe("Browser-safety static checks", () => {
    it("contains no Math.random calls or node: imports in src/lib/doppelkopf/v3/prng/", () => {
      const prngDir = resolve(process.cwd(), "src/lib/doppelkopf/v3/prng");
      const files = readdirSync(prngDir).filter((file) => file.endsWith(".ts"));
      assert.ok(files.length > 0);

      for (const file of files) {
        const content = readFileSync(join(prngDir, file), "utf8");
        assert.equal(
          content.includes("Math.random"),
          false,
          `Found forbidden Math.random in ${file}`,
        );
        assert.equal(
          /\bfrom\s+["']node:/.test(content),
          false,
          `Found forbidden node: import in ${file}`,
        );
      }
    });
  });
});
