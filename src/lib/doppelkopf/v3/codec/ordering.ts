import { CanonicalCodecError } from "./errors";

const SUIT_ORDER: Readonly<Record<string, number>> = {
  C: 0,
  S: 1,
  H: 2,
  D: 3,
};

const RANK_ORDER: Readonly<Record<string, number>> = {
  A: 0,
  T: 1,
  K: 2,
  Q: 3,
  J: 4,
  "9": 5,
};

const CARD_ID_PATTERN = /^([CSHD])(A|T|K|Q|J|9)(?:#(\d+))?$/;

interface ParsedCardKey {
  readonly standard: boolean;
  readonly suit: number;
  readonly rank: number;
  readonly copy: number;
  readonly raw: string;
}

function parseCardKey(card: string): ParsedCardKey {
  const match = CARD_ID_PATTERN.exec(card);
  if (!match) {
    return {
      standard: false,
      suit: 99,
      rank: 99,
      copy: 99,
      raw: card,
    };
  }

  const suitToken = match[1]!;
  const rankToken = match[2]!;
  const copyToken = match[3];

  return {
    standard: true,
    suit: SUIT_ORDER[suitToken] ?? 99,
    rank: RANK_ORDER[rankToken] ?? 99,
    copy: copyToken === undefined ? -1 : Number.parseInt(copyToken, 10),
    raw: card,
  };
}

/**
 * Locale-independent UTF-16 code unit comparator.
 */
export function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Deterministic comparator for canonical card types ("CA".."D9") and physical
 * card IDs ("CA#0".."D9#1"). Standard cards sort by suit (C, S, H, D), rank
 * (A, T/10, K, Q, J, 9), then copy index (canonical type before #0, #1, ...).
 * Any non-standard card strings sort after standard cards by UTF-16 code units.
 */
export function compareCardIds(a: string, b: string): number {
  if (a === b) {
    return 0;
  }

  const ka = parseCardKey(a);
  const kb = parseCardKey(b);

  if (ka.standard !== kb.standard) {
    return ka.standard ? -1 : 1;
  }
  if (ka.suit !== kb.suit) {
    return ka.suit - kb.suit;
  }
  if (ka.rank !== kb.rank) {
    return ka.rank - kb.rank;
  }
  if (ka.copy !== kb.copy) {
    return ka.copy - kb.copy;
  }
  return compareCodeUnits(ka.raw, kb.raw);
}

/**
 * Returns a new array of strings sorted by UTF-16 code unit order.
 */
export function canonicalSortStrings(
  items: readonly string[],
): readonly string[] {
  return [...items].sort(compareCodeUnits);
}

/**
 * Returns a new deduplicated array of strings sorted by UTF-16 code unit order.
 */
export function canonicalUniqueSortedStrings(
  items: readonly string[],
): readonly string[] {
  const sorted = [...items].sort(compareCodeUnits);
  const unique: string[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const current = sorted[i]!;
    if (i === 0 || current !== sorted[i - 1]) {
      unique.push(current);
    }
  }
  return unique;
}

/**
 * Returns a new array of card IDs sorted in deterministic canonical card order.
 * Supports both canonical card types ("CA".."D9") and physical IDs ("CA#0".."D9#1").
 */
export function canonicalSortCards(
  cards: readonly string[],
): readonly string[] {
  return [...cards].sort(compareCardIds);
}

/**
 * Returns a new array of actions sorted by `actionId` in UTF-16 code unit order.
 */
export function canonicalSortActions<T extends { actionId: string }>(
  actions: readonly T[],
): readonly T[] {
  return [...actions].sort((a, b) => compareCodeUnits(a.actionId, b.actionId));
}

/**
 * Fails closed with `CanonicalCodecError` (`UNKNOWN_SCHEMA`) if `schema` is not
 * one of the allowed schema identifiers.
 */
export function assertKnownSchema<T extends string>(
  schema: unknown,
  allowed: readonly T[],
): asserts schema is T {
  if (
    typeof schema !== "string" ||
    !(allowed as readonly string[]).includes(schema)
  ) {
    const expected = allowed.length > 0 ? allowed.join(", ") : "<none>";
    const received =
      typeof schema === "string"
        ? JSON.stringify(schema)
        : typeof schema === "object" && schema !== null
          ? Object.prototype.toString.call(schema)
          : String(schema);
    throw new CanonicalCodecError(
      "UNKNOWN_SCHEMA",
      `Unknown schema ${received}; expected one of: ${expected}`,
    );
  }
}
