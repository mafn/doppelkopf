export const SUITS = ["C", "S", "H", "D"] as const;
export type Suit = (typeof SUITS)[number];

export const RANKS = ["A", "T", "K", "Q", "J", "9"] as const;
export type Rank = (typeof RANKS)[number];

export const RANKS_40 = ["A", "T", "K", "Q", "J"] as const;

export type CardTypeId = `${Suit}${Rank}`;
export type CardCopy = 0 | 1;
export type PhysicalCardId = `${CardTypeId}#${CardCopy}`;

export const DECK_SIZES = [40, 48] as const;
export type DeckSize = (typeof DECK_SIZES)[number];

export interface ParsedCardTypeId {
  readonly suit: Suit;
  readonly rank: Rank;
  readonly cardType: CardTypeId;
}

export interface ParsedPhysicalCardId extends ParsedCardTypeId {
  readonly copy: CardCopy;
}

const SUIT_SET: ReadonlySet<string> = new Set(SUITS);
const RANK_SET: ReadonlySet<string> = new Set(RANKS);

function buildDeck(ranks: readonly Rank[]): readonly PhysicalCardId[] {
  const cards: PhysicalCardId[] = [];
  for (const suit of SUITS) {
    for (const rank of ranks) {
      cards.push(`${suit}${rank}#0`);
      cards.push(`${suit}${rank}#1`);
    }
  }
  return Object.freeze(cards);
}

const CANONICAL_DECK_48: readonly PhysicalCardId[] = buildDeck(RANKS);
const CANONICAL_DECK_40: readonly PhysicalCardId[] = buildDeck(RANKS_40);

export function createDeck(deckSize: DeckSize): readonly PhysicalCardId[] {
  if (deckSize === 48) {
    return CANONICAL_DECK_48;
  }
  if (deckSize === 40) {
    return CANONICAL_DECK_40;
  }
  throw new RangeError(
    `Unsupported deck size: ${String(deckSize)} (expected 40 or 48)`,
  );
}

export function isCardTypeId(id: string): id is CardTypeId {
  if (typeof id !== "string" || id.length !== 2) {
    return false;
  }
  return SUIT_SET.has(id[0]!) && RANK_SET.has(id[1]!);
}

export function parseCardTypeId(id: string): ParsedCardTypeId {
  if (!isCardTypeId(id)) {
    throw new RangeError(`Invalid CardTypeId: ${String(id)}`);
  }
  return {
    suit: id[0] as Suit,
    rank: id[1] as Rank,
    cardType: id,
  };
}

export function isPhysicalCardId(id: string): id is PhysicalCardId {
  if (typeof id !== "string" || id.length !== 4 || id[2] !== "#") {
    return false;
  }
  const copyChar = id[3];
  if (copyChar !== "0" && copyChar !== "1") {
    return false;
  }
  return isCardTypeId(id.slice(0, 2));
}

export function parsePhysicalCardId(id: string): ParsedPhysicalCardId {
  if (!isPhysicalCardId(id)) {
    throw new RangeError(`Invalid PhysicalCardId: ${String(id)}`);
  }
  const cardType = id.slice(0, 2) as CardTypeId;
  return {
    suit: id[0] as Suit,
    rank: id[1] as Rank,
    cardType,
    copy: id[3] === "0" ? 0 : 1,
  };
}

export function cardTypeOf(id: PhysicalCardId): CardTypeId {
  return parsePhysicalCardId(id).cardType;
}
