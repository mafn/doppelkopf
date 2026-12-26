import type { Seat } from "../engine/contracts/core";
import {
  createDeck,
  isPhysicalCardId,
  parsePhysicalCardId,
  type DeckSize,
  type PhysicalCardId,
} from "../prng/deck";
import { openingSeatForDealer, SEATS, type DealResult } from "../prng/deal";
import { createPrng } from "../prng/prng";

export interface ExplicitHandsOptions {
  readonly hands: Readonly<Record<Seat, readonly PhysicalCardId[]>>;
  readonly dealer: Seat;
  readonly deckSize: DeckSize;
  readonly seed?: number;
}

function formatUnknown(value: unknown): string {
  if (typeof value === "object" && value !== null) {
    return Object.prototype.toString.call(value);
  }
  return String(value);
}

function assertValidSeat(seat: number, label: string): asserts seat is Seat {
  if (!Number.isInteger(seat) || seat < 0 || seat > 3) {
    throw new RangeError(
      `Invalid ${label} seat: ${formatUnknown(seat)} (expected 0 | 1 | 2 | 3)`,
    );
  }
}

/**
 * Validated test-only deal builder from explicit physical hands.
 * Lives in `v3/testkit/` and is intentionally excluded from the production `v3` entry point.
 */
export function createDealFromExplicitHands(
  options: ExplicitHandsOptions,
): DealResult {
  assertValidSeat(options.dealer, "dealer");
  const expectedDeck = createDeck(options.deckSize);
  const expectedSet = new Set<string>(expectedDeck);
  const expectedHandSize = options.deckSize / 4;

  if (options.hands === null || typeof options.hands !== "object") {
    throw new TypeError("Explicit deal hands must be an object keyed by seat");
  }

  const seen = new Set<string>();
  const clonedHands: Record<Seat, readonly PhysicalCardId[]> = {
    0: [],
    1: [],
    2: [],
    3: [],
  };

  for (const seat of SEATS) {
    const hand = options.hands[seat];
    if (!Array.isArray(hand)) {
      throw new TypeError(`Explicit hand for seat ${seat} must be an array`);
    }
    if (hand.length !== expectedHandSize) {
      throw new RangeError(
        `Seat ${seat} hand has ${hand.length} cards, expected ${expectedHandSize} for a ${options.deckSize}-card deck`,
      );
    }

    for (const card of hand) {
      if (!isPhysicalCardId(card)) {
        throw new RangeError(
          `Invalid physical card ID in seat ${seat} hand: ${formatUnknown(card)}`,
        );
      }
      if (!expectedSet.has(card)) {
        const parsed = parsePhysicalCardId(card);
        throw new RangeError(
          `Card ${card} (rank ${parsed.rank}) is not allowed in a ${options.deckSize}-card deck`,
        );
      }
      if (seen.has(card)) {
        throw new RangeError(
          `Duplicate physical card ${card} found in explicit deal`,
        );
      }
      seen.add(card);
    }

    clonedHands[seat] = Object.freeze(hand.slice());
  }

  if (seen.size !== expectedDeck.length) {
    throw new RangeError(
      `Explicit deal contains ${seen.size} unique cards, expected ${expectedDeck.length}`,
    );
  }

  const seed = options.seed ?? 0;
  const finalPrng = createPrng(seed, "deal").snapshot();

  return Object.freeze({
    hands: Object.freeze(clonedHands),
    dealer: options.dealer,
    openingSeat: openingSeatForDealer(options.dealer),
    deckSize: options.deckSize,
    finalPrng,
  });
}
