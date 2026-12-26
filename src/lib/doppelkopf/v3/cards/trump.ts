import {
  parseCardTypeId,
  type CardTypeId,
  type Rank,
  type Suit,
} from "../prng/deck";
import { SOLO_FAMILIES, type SoloFamilyV3 } from "../rules/types";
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

const SUIT_TRUMP_REMAINING_RANKS_48: readonly Rank[] = Object.freeze([
  "A",
  "T",
  "K",
  "9",
]);

const SUIT_TRUMP_REMAINING_RANKS_40: readonly Rank[] = Object.freeze([
  "A",
  "T",
  "K",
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

const SOLO_FAMILY_SET: ReadonlySet<string> = new Set<string>(SOLO_FAMILIES);

const VALID_CONTRACT_TYPES: ReadonlySet<string> = new Set<string>([
  "normal",
  "hochzeit",
  "armut",
  "solo",
]);

export function validateCardMechanicsContext(
  ctx: CardMechanicsContextV3,
): void {
  if (
    !ctx.contract ||
    typeof ctx.contract !== "object" ||
    !VALID_CONTRACT_TYPES.has(ctx.contract.type)
  ) {
    throw new RangeError(
      `Invalid CardMechanicsContextV3: unknown contract type "${String((ctx.contract as { type?: unknown } | undefined)?.type)}"`,
    );
  }

  if (
    ctx.contract.type === "solo" &&
    !SOLO_FAMILY_SET.has(ctx.contract.family)
  ) {
    throw new RangeError(
      `Invalid CardMechanicsContextV3: unknown solo family "${String(ctx.contract.family)}"`,
    );
  }

  if (ctx.trumpConfig.deckSize !== 40 && ctx.trumpConfig.deckSize !== 48) {
    throw new RangeError(
      `Invalid CardMechanicsContextV3: invalid deckSize "${String(ctx.trumpConfig.deckSize)}"`,
    );
  }

  if (ctx.superschweineActive && !ctx.schweineActive) {
    throw new RangeError(
      "Invalid CardMechanicsContextV3: superschweineActive requires schweineActive",
    );
  }
  if (ctx.schweineActive && !ctx.trumpConfig.schweineEnabled) {
    throw new RangeError(
      "Invalid CardMechanicsContextV3: schweineActive requires trumpConfig.schweineEnabled",
    );
  }
  if (
    ctx.superschweineActive &&
    (!ctx.trumpConfig.superschweineEnabled || ctx.trumpConfig.deckSize !== 48)
  ) {
    throw new RangeError(
      "Invalid CardMechanicsContextV3: superschweineActive requires trumpConfig.superschweineEnabled and deckSize 48",
    );
  }

  if (
    ctx.contract.type === "solo" &&
    (ctx.schweineActive || ctx.superschweineActive)
  ) {
    const soloSuit = SOLO_FAMILY_TO_SUIT[ctx.contract.family];
    if (soloSuit === undefined) {
      throw new RangeError(
        `Invalid CardMechanicsContextV3: Schweine/Superschweine cannot be active in "${ctx.contract.family}" solo`,
      );
    }
    if (!ctx.trumpConfig.schweineInSolo) {
      throw new RangeError(
        `Invalid CardMechanicsContextV3: Schweine/Superschweine in "${ctx.contract.family}" solo require trumpConfig.schweineInSolo`,
      );
    }
  }
}

interface CachedTrumpEntry {
  readonly table: readonly CardTypeId[];
  readonly rankByCardType: ReadonlyMap<CardTypeId, number>;
}

const TRUMP_TABLE_CACHE = new Map<string, CachedTrumpEntry>();

function buildTrumpCacheKey(ctx: CardMechanicsContextV3): string {
  const contractKey =
    ctx.contract.type === "solo"
      ? `solo:${ctx.contract.family}`
      : ctx.contract.type;
  return `${ctx.trumpConfig.deckSize}|${contractKey}|${ctx.trumpConfig.normalTrumpSuit}|${ctx.schweineActive ? 1 : 0}|${ctx.superschweineActive ? 1 : 0}`;
}

function computeTrumpTable(ctx: CardMechanicsContextV3): readonly CardTypeId[] {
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

  if (superschweineActive) {
    pushUnique(`${trumpSuit}9` as CardTypeId);
  }
  if (schweineActive) {
    pushUnique(`${trumpSuit}A` as CardTypeId);
  }

  pushUnique("HT");
  for (const queen of QUEENS_TRUMP_ORDER) {
    pushUnique(queen);
  }
  for (const jack of JACKS_TRUMP_ORDER) {
    pushUnique(jack);
  }
  const remainingRanks =
    trumpConfig.deckSize === 40
      ? SUIT_TRUMP_REMAINING_RANKS_40
      : SUIT_TRUMP_REMAINING_RANKS_48;
  for (const rank of remainingRanks) {
    pushUnique(`${trumpSuit}${rank}` as CardTypeId);
  }

  return Object.freeze(table);
}

function getCachedTrumpEntry(ctx: CardMechanicsContextV3): CachedTrumpEntry {
  validateCardMechanicsContext(ctx);

  const key = buildTrumpCacheKey(ctx);
  const cached = TRUMP_TABLE_CACHE.get(key);
  if (cached !== undefined) {
    return cached;
  }

  const table = computeTrumpTable(ctx);
  const rankByCardType = new Map<CardTypeId, number>();
  for (let i = 0; i < table.length; i += 1) {
    rankByCardType.set(table[i]!, table.length - i);
  }

  const entry: CachedTrumpEntry = Object.freeze({
    table,
    rankByCardType,
  });
  TRUMP_TABLE_CACHE.set(key, entry);
  return entry;
}

export function orderedTrumpTable(
  ctx: CardMechanicsContextV3,
): readonly CardTypeId[] {
  return getCachedTrumpEntry(ctx).table;
}

export function trumpRank(
  card: CardInput,
  ctx: CardMechanicsContextV3,
): number | null {
  const cardType = toCardTypeId(card);
  return getCachedTrumpEntry(ctx).rankByCardType.get(cardType) ?? null;
}

export function isTrump(card: CardInput, ctx: CardMechanicsContextV3): boolean {
  const cardType = toCardTypeId(card);
  return getCachedTrumpEntry(ctx).rankByCardType.has(cardType);
}

export function classifyCard(
  card: CardInput,
  ctx: CardMechanicsContextV3,
): CardCategoryV3 {
  const cardType = toCardTypeId(card);
  if (getCachedTrumpEntry(ctx).rankByCardType.has(cardType)) {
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
  if (getCachedTrumpEntry(ctx).rankByCardType.has(cardType)) {
    return null;
  }
  const { rank } = parseCardTypeId(cardType);
  return NON_TRUMP_RANK_STRENGTH[rank];
}
