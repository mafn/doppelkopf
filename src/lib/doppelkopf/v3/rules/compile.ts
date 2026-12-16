import { hashCanonicalWithDomain } from "../codec";
import {
  COMPILED_RULESET_SCHEMA,
  RULESET_HASH_DOMAIN,
  RULESET_MECHANICS_HASH_DOMAIN,
  type CompiledRulesetDerivedV3,
  type CompiledRulesetV3,
  type ReservationKindV3,
  type RulesetCompileResult,
  type RulesetSpecV3,
  RulesetCompileError,
} from "./types";
import { validateRulesetSpec } from "./validate";

function deepFreezeInternal<T>(value: T, visited: WeakSet<object>): T {
  if (
    value === null ||
    (typeof value !== "object" && typeof value !== "function")
  ) {
    return value;
  }
  const obj = value as unknown as object;
  if (visited.has(obj)) {
    return value;
  }
  visited.add(obj);

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreezeInternal(value[i], visited);
    }
  } else {
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      deepFreezeInternal(record[key], visited);
    }
  }
  return Object.isFrozen(value) ? value : Object.freeze(value);
}

export function deepFreeze<T>(value: T): T {
  return deepFreezeInternal(value, new WeakSet<object>());
}

function buildReservationPrecedenceRank(
  precedence: readonly ReservationKindV3[],
): Readonly<Record<ReservationKindV3, number>> {
  const rank: Partial<Record<ReservationKindV3, number>> = {};
  for (let i = 0; i < precedence.length; i += 1) {
    rank[precedence[i]!] = i;
  }
  return rank as Readonly<Record<ReservationKindV3, number>>;
}

function buildDerived(spec: RulesetSpecV3): CompiledRulesetDerivedV3 {
  const cardsPerSeat: 10 | 12 = spec.deckSize === 48 ? 12 : 10;
  const tricksPerHand: 10 | 12 = cardsPerSeat;

  return {
    cardsPerSeat,
    tricksPerHand,
    totalEyes: 240,
    phases: {
      povertyEnabled: spec.armut.enabled,
      hochzeitEnabled: spec.hochzeit.enabled,
      announcementsEnabled: spec.announcements.enabled,
      schweineEnabled: spec.promotions.schweineEnabled,
      superschweineEnabled: spec.promotions.superschweineEnabled,
      throwEnabled:
        spec.redeals.fiveNinesThrow ||
        spec.redeals.fiveKingsThrow ||
        spec.redeals.noTrumpThrow,
    },
    reservationPrecedenceRank: buildReservationPrecedenceRank(
      spec.solos.reservationPrecedence,
    ),
    enabledSoloFamilySet: [...spec.solos.enabledFamilies],
    announcementWindows: {
      reKontraMinCards: spec.announcements.reKontraMinCards,
      no90MinCards: spec.announcements.no90MinCards,
      no60MinCards: spec.announcements.no60MinCards,
      no30MinCards: spec.announcements.no30MinCards,
      schwarzMinCards: spec.announcements.schwarzMinCards,
    },
    trumpConfig: {
      deckSize: spec.deckSize,
      dulleTieMode: spec.trump.dulleTieMode,
      normalTrumpSuit: spec.trump.normalTrumpSuit,
      schweineEnabled: spec.promotions.schweineEnabled,
      superschweineEnabled: spec.promotions.superschweineEnabled,
      schweineInSolo: spec.promotions.schweineInSolo,
    },
  };
}

export function compileRuleset(spec: unknown): RulesetCompileResult {
  const validated = validateRulesetSpec(spec);
  if (!validated.ok) {
    return {
      ok: false,
      diagnostics: deepFreeze([...validated.diagnostics]),
    };
  }

  const canonicalSpec = validated.spec;
  const { id: _ignoredId, ...mechanicsPayload } = canonicalSpec;

  const hash = hashCanonicalWithDomain(RULESET_HASH_DOMAIN, canonicalSpec);
  const mechanicsHash = hashCanonicalWithDomain(
    RULESET_MECHANICS_HASH_DOMAIN,
    mechanicsPayload,
  );

  const compiled: CompiledRulesetV3 = {
    schema: COMPILED_RULESET_SCHEMA,
    id: canonicalSpec.id,
    hash,
    mechanicsHash,
    spec: canonicalSpec,
    derived: buildDerived(canonicalSpec),
  };

  return {
    ok: true,
    ruleset: deepFreeze(compiled),
  };
}

export function compileRulesetOrThrow(spec: unknown): CompiledRulesetV3 {
  const result = compileRuleset(spec);
  if (!result.ok) {
    throw new RulesetCompileError(result.diagnostics);
  }
  return result.ruleset;
}
