import {
  cardTypeOf,
  isCardTypeId,
  isPhysicalCardId,
  parseCardTypeId,
  type CardTypeId,
  type Rank,
} from "../prng/deck";
import type { CardInput } from "./types";

export const CARD_POINTS_BY_RANK: Readonly<Record<Rank, number>> =
  Object.freeze({
    A: 11,
    T: 10,
    K: 4,
    Q: 3,
    J: 2,
    "9": 0,
  });

export function toCardTypeId(card: CardInput): CardTypeId {
  if (isCardTypeId(card)) {
    return card;
  }
  if (isPhysicalCardId(card)) {
    return cardTypeOf(card);
  }
  throw new RangeError(`Invalid card input: ${String(card)}`);
}

export function cardPoints(card: CardInput): number {
  const { rank } = parseCardTypeId(toCardTypeId(card));
  return CARD_POINTS_BY_RANK[rank];
}

export function trickPoints(cards: readonly CardInput[]): number {
  let total = 0;
  for (const card of cards) {
    total += cardPoints(card);
  }
  return total;
}
