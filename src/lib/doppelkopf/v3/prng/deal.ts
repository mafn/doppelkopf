import type { RelativeSeat, Seat } from "../engine/contracts/core";
import { createDeck, type DeckSize, type PhysicalCardId } from "./deck";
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

function formatUnknown(value: unknown): string {
  if (typeof value === "object" && value !== null) {
    return Object.prototype.toString.call(value);
  }
  return String(value);
}

function assertValidSeat(seat: number, label = "seat"): asserts seat is Seat {
  if (seat !== 0 && seat !== 1 && seat !== 2 && seat !== 3) {
    throw new RangeError(
      `Invalid ${label}: ${formatUnknown(seat)} (expected 0, 1, 2, or 3)`,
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
