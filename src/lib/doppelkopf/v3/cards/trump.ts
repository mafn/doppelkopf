import {
  parseCardTypeId,
  type CardTypeId,
  type Rank,
  type Suit,
} from "../prng/deck";
import type { SoloFamilyV3 } from "../rules/types";
import { toCardTypeId } from "./points";
import type {
  CardCategoryV3,
  CardInput,
  CardMechanicsContextV3,
} from "./types";

const QUEENS_TRUMP_ORDER: readonly CardTypeId[] = Object.freeze([
  "CQ",
  "SQ",
  "HQ",
  "DQ",
]);

const JACKS_TRUMP_ORDER: readonly CardTypeId[] = Object.freeze([
  "CJ",
  "SJ",
  "HJ",
  "DJ",
]);

const EMPTY_TRUMP_ORDER: readonly CardTypeId[] = Object.freeze([]);

const SUIT_TRUMP_REMAINING_RANKS: readonly Rank[] = Object.freeze([
  "A",
  "T",
  "K",
  "9",
]);

const NON_TRUMP_RANK_STRENGTH: Readonly<Record<Rank, number>> = Object.freeze({
  A: 6,
  T: 5,
  K: 4,
  Q: 3,
  J: 2,
  "9": 1,
});

const SOLO_FAMILY_TO_SUIT: Readonly<Partial<Record<SoloFamilyV3, Suit>>> =
  Object.freeze({
    clubs: "C",
    spades: "S",
    hearts: "H",
    diamonds: "D",
  });

export function validateCardMechanicsContext(
  ctx: CardMechanicsContextV3,
): void {
  if (ctx.superschweineActive && !ctx.schweineActive) {
    throw new RangeError(
      "Invalid CardMechanicsContextV3: superschweineActive requires schweineActive",
    );
  }
  if (ctx.schweineActive && ctx.trumpConfig.schweineCardType === null) {
    throw new RangeError(
      "Invalid CardMechanicsContextV3: schweineActive requires non-null schweineCardType",
    );
  }
  if (
    ctx.superschweineActive &&
    ctx.trumpConfig.superschweineCardType === null
  ) {
    throw new RangeError(
      "Invalid CardMechanicsContextV3: superschweineActive requires non-null superschweineCardType",
    );
  }
}

export function orderedTrumpTable(
  ctx: CardMechanicsContextV3,
): readonly CardTypeId[] {
  validateCardMechanicsContext(ctx);

  const { contract, trumpConfig, schweineActive, superschweineActive } = ctx;

  if (contract.type === "solo") {
    if (contract.family === "fleischlos") {
      return EMPTY_TRUMP_ORDER;
    }
    if (contract.family === "queens") {
      return QUEENS_TRUMP_ORDER;
    }
    if (contract.family === "jacks") {
      return JACKS_TRUMP_ORDER;
    }
  }

  const trumpSuit: Suit =
    contract.type === "solo"
      ? SOLO_FAMILY_TO_SUIT[contract.family]!
      : trumpConfig.normalTrumpSuit;

  const table: CardTypeId[] = [];
  const seen = new Set<CardTypeId>();

  const pushUnique = (cardType: CardTypeId): void => {
    if (!seen.has(cardType)) {
      seen.add(cardType);
      table.push(cardType);
    }
  };

  if (superschweineActive && trumpConfig.superschweineCardType !== null) {
    pushUnique(trumpConfig.superschweineCardType);
  }
  if (schweineActive && trumpConfig.schweineCardType !== null) {
    pushUnique(trumpConfig.schweineCardType);
  }

  pushUnique("HT");
  for (const queen of QUEENS_TRUMP_ORDER) {
    pushUnique(queen);
  }
  for (const jack of JACKS_TRUMP_ORDER) {
    pushUnique(jack);
  }
  for (const rank of SUIT_TRUMP_REMAINING_RANKS) {
    pushUnique(`${trumpSuit}${rank}` as CardTypeId);
  }

  return Object.freeze(table);
}

export function trumpRank(
  card: CardInput,
  ctx: CardMechanicsContextV3,
): number | null {
  const cardType = toCardTypeId(card);
  const table = orderedTrumpTable(ctx);
  const index = table.indexOf(cardType);
  if (index === -1) {
    return null;
  }
  return table.length - index;
}

export function isTrump(card: CardInput, ctx: CardMechanicsContextV3): boolean {
  return trumpRank(card, ctx) !== null;
}

export function classifyCard(
  card: CardInput,
  ctx: CardMechanicsContextV3,
): CardCategoryV3 {
  const cardType = toCardTypeId(card);
  if (isTrump(cardType, ctx)) {
    return { isTrump: true };
  }
  const { suit } = parseCardTypeId(cardType);
  return { isTrump: false, suit };
}

export function nonTrumpSuitRank(
  card: CardInput,
  ctx: CardMechanicsContextV3,
): number | null {
  const cardType = toCardTypeId(card);
  if (isTrump(cardType, ctx)) {
    return null;
  }
  const { rank } = parseCardTypeId(cardType);
  return NON_TRUMP_RANK_STRENGTH[rank];
}
