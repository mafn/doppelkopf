import type { RelativeSeat, Seat } from "../engine/contracts/core";
import {
  createDeck,
  isPhysicalCardId,
  parsePhysicalCardId,
  type DeckSize,
  type PhysicalCardId,
} from "./deck";
import { createPrng, type PrngDescriptorV3 } from "./prng";

export const SEATS = [0, 1, 2, 3] as const;

export interface DealResult {
  readonly hands: Readonly<Record<Seat, readonly PhysicalCardId[]>>;
  readonly dealer: Seat;
  readonly openingSeat: Seat;
  readonly deckSize: DeckSize;
  readonly finalPrng: PrngDescriptorV3;
}

export interface DealHandsOptions {
  readonly seed: number;
  readonly dealer: Seat;
  readonly deckSize: DeckSize;
}

export interface ExplicitHandsOptions {
  readonly hands: Readonly<Record<Seat, readonly PhysicalCardId[]>>;
  readonly dealer: Seat;
  readonly deckSize: DeckSize;
  readonly seed?: number;
}

function assertValidSeat(seat: number, label = "seat"): asserts seat is Seat {
  if (seat !== 0 && seat !== 1 && seat !== 2 && seat !== 3) {
    throw new RangeError(
      `Invalid ${label}: ${String(seat)} (expected 0, 1, 2, or 3)`,
    );
  }
}

export function nextSeat(seat: Seat): Seat {
  assertValidSeat(seat);
  return ((seat + 1) % 4) as Seat;
}

export function seatOrderFrom(start: Seat): readonly [Seat, Seat, Seat, Seat] {
  assertValidSeat(start, "start seat");
  return Object.freeze([
    start,
    ((start + 1) % 4) as Seat,
    ((start + 2) % 4) as Seat,
    ((start + 3) % 4) as Seat,
  ] as const);
}

export function openingSeatForDealer(dealer: Seat): Seat {
  assertValidSeat(dealer, "dealer");
  return ((dealer + 1) % 4) as Seat;
}

export function relativeSeat(actor: Seat, target: Seat): RelativeSeat {
  assertValidSeat(actor, "actor");
  assertValidSeat(target, "target");
  return ((target - actor + 4) % 4) as RelativeSeat;
}

export function absoluteSeat(actor: Seat, relative: RelativeSeat): Seat {
  assertValidSeat(actor, "actor");
  assertValidSeat(relative, "relative seat");
  return ((actor + relative) % 4) as Seat;
}

export function dealHands(options: DealHandsOptions): DealResult {
  assertValidSeat(options.dealer, "dealer");
  const deck = createDeck(options.deckSize);
  const prng = createPrng(options.seed, "deal");
  const shuffled = prng.shuffle(deck);
  const handSize = options.deckSize / 4;

  const hands: Readonly<Record<Seat, readonly PhysicalCardId[]>> =
    Object.freeze({
      0: Object.freeze(shuffled.slice(0, handSize)),
      1: Object.freeze(shuffled.slice(handSize, handSize * 2)),
      2: Object.freeze(shuffled.slice(handSize * 2, handSize * 3)),
      3: Object.freeze(shuffled.slice(handSize * 3, handSize * 4)),
    });

  return Object.freeze({
    hands,
    dealer: options.dealer,
    openingSeat: openingSeatForDealer(options.dealer),
    deckSize: options.deckSize,
    finalPrng: prng.snapshot(),
  });
}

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
          `Invalid physical card ID in seat ${seat} hand: ${String(card)}`,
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
