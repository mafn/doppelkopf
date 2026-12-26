import { compareCodeUnits } from "../codec";
import type { DeckSize } from "../prng/deck";
import {
  ARMUT_NO_ACCEPTANCE_OUTCOMES,
  DEALER_ROTATIONS,
  DULLE_TIE_MODES,
  HOCHZEIT_FINDING_RULES,
  HOCHZEIT_SHIFT_RULES,
  HOCHZEIT_UNRESOLVED_FALLBACKS,
  RESERVATION_KINDS,
  RULESET_SPEC_SCHEMA,
  SCHWEINE_TIMINGS,
  SOLO_FAMILIES,
  SOLO_LEADERS,
  TIE_120_WINNERS,
  type ArmutNoAcceptanceOutcomeV3,
  type DealerRotationV3,
  type DulleTieModeV3,
  type HochzeitFindingRuleV3,
  type HochzeitShiftRuleV3,
  type HochzeitUnresolvedFallbackV3,
  type ReservationKindV3,
  type RulesetAnnouncementsSpecV3,
  type RulesetArmutSpecV3,
  type RulesetDiagnostic,
  type RulesetDiagnosticCode,
  type RulesetHochzeitSpecV3,
  type RulesetPromotionsSpecV3,
  type RulesetRedealsSpecV3,
  type RulesetScoringSpecialsSpecV3,
  type RulesetScoringSpecV3,
  type RulesetSessionSpecV3,
  type RulesetSolosSpecV3,
  type RulesetSpecV3,
  type RulesetTrumpSpecV3,
  type SchweineTimingV3,
  type SoloFamilyV3,
  type SoloLeaderV3,
  type Tie120WinnerV3,
} from "./types";

const ID_SLUG_PATTERN = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;

const ROOT_KEYS = [
  "schema",
  "id",
  "deckSize",
  "solos",
  "hochzeit",
  "armut",
  "trump",
  "promotions",
  "announcements",
  "scoring",
  "redeals",
  "session",
] as const;

const SOLOS_KEYS = [
  "enabledFamilies",
  "reservationPrecedence",
  "soloLeader",
] as const;

const HOCHZEIT_KEYS = [
  "enabled",
  "findingRule",
  "clarificationMaxTrick",
  "unresolvedFallback",
  "silentSoloEnabled",
] as const;

const ARMUT_KEYS = [
  "enabled",
  "maxTrumpsToDeclare",
  "exchangeCount",
  "mustOfferAllTrumps",
  "noAcceptanceOutcome",
] as const;

const TRUMP_KEYS = ["dulleTieMode", "normalTrumpSuit"] as const;

const PROMOTIONS_KEYS = [
  "schweineEnabled",
  "schweineTiming",
  "superschweineEnabled",
  "schweineInSolo",
] as const;

const ANNOUNCEMENTS_KEYS = [
  "enabled",
  "reKontraMinCards",
  "no90MinCards",
  "no60MinCards",
  "no30MinCards",
  "schwarzMinCards",
  "hochzeitShiftRule",
  "pflichtansageOnNo90",
] as const;

const SCORING_KEYS = [
  "specials",
  "specialsInSolo",
  "againstTheOldBonus",
  "tie120Winner",
  "soloMultiplier",
] as const;

const SCORING_SPECIALS_KEYS = [
  "fuchsGefangen",
  "doppelkopf",
  "karlchen",
  "karlchenGefangen",
] as const;

const REDEALS_KEYS = [
  "fiveNinesThrow",
  "fiveKingsThrow",
  "noTrumpThrow",
] as const;

const SESSION_KEYS = [
  "bockEnabled",
  "pflichtsoloEnabled",
  "dealerRotation",
] as const;

export type RulesetValidationResult =
  | { readonly ok: true; readonly spec: RulesetSpecV3 }
  | { readonly ok: false; readonly diagnostics: readonly RulesetDiagnostic[] };

type PlainRecord = Record<string, unknown>;

function isPlainObject(value: unknown): value is PlainRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function joinPath(base: string, key: string): string {
  return base.length === 0 ? key : `${base}.${key}`;
}

function pushDiag(
  diagnostics: RulesetDiagnostic[],
  code: RulesetDiagnosticCode,
  path: string,
  message: string,
): void {
  diagnostics.push({ code, path, message });
}

function checkUnknownKeys(
  obj: PlainRecord,
  allowedKeys: readonly string[],
  basePath: string,
  diagnostics: RulesetDiagnostic[],
): void {
  const allowed = new Set<string>(allowedKeys);
  const ownKeys = Object.keys(obj).sort(compareCodeUnits);
  for (const key of ownKeys) {
    if (!allowed.has(key)) {
      const path = joinPath(basePath, key);
      const val = Object.getOwnPropertyDescriptor(obj, key)?.value;
      if (typeof val === "function") {
        pushDiag(
          diagnostics,
          "FUNCTION_NOT_ALLOWED",
          path,
          `Functions/callbacks are not allowed in ruleset specs (found at "${path}")`,
        );
      }
      pushDiag(
        diagnostics,
        "UNKNOWN_KEY",
        path,
        `Unknown key "${key}" is not allowed`,
      );
    }
  }

  const symbols = Object.getOwnPropertySymbols(obj);
  for (const sym of symbols) {
    const label = sym.toString();
    const path = joinPath(basePath, label);
    pushDiag(
      diagnostics,
      "UNKNOWN_KEY",
      path,
      `Symbol key ${label} is not allowed in ruleset specs`,
    );
  }
}

function readRequiredField(
  obj: PlainRecord,
  key: string,
  basePath: string,
  diagnostics: RulesetDiagnostic[],
): {
  readonly present: boolean;
  readonly value: unknown;
  readonly path: string;
} {
  const path = joinPath(basePath, key);
  const descriptor = Object.getOwnPropertyDescriptor(obj, key);
  if (descriptor !== undefined && !("value" in descriptor)) {
    pushDiag(
      diagnostics,
      "FUNCTION_NOT_ALLOWED",
      path,
      `Accessor properties are not allowed at "${path}"`,
    );
    return { present: false, value: undefined, path };
  }
  const value: unknown = descriptor?.value;
  if (value === undefined) {
    pushDiag(
      diagnostics,
      "MISSING_FIELD",
      path,
      `Missing required field "${path}"`,
    );
    return { present: false, value: undefined, path };
  }
  if (typeof value === "function") {
    pushDiag(
      diagnostics,
      "FUNCTION_NOT_ALLOWED",
      path,
      `Functions/callbacks are not allowed at "${path}"`,
    );
    return { present: false, value: undefined, path };
  }
  return { present: true, value, path };
}

function readPlainSection(
  obj: PlainRecord,
  key: string,
  allowedKeys: readonly string[],
  basePath: string,
  diagnostics: RulesetDiagnostic[],
): PlainRecord | null {
  const field = readRequiredField(obj, key, basePath, diagnostics);
  if (!field.present) {
    return null;
  }
  if (!isPlainObject(field.value)) {
    pushDiag(
      diagnostics,
      "INVALID_OBJECT",
      field.path,
      `Expected plain object at "${field.path}"`,
    );
    return null;
  }
  checkUnknownKeys(field.value, allowedKeys, field.path, diagnostics);
  return field.value;
}

function readBoolean(
  obj: PlainRecord,
  key: string,
  basePath: string,
  diagnostics: RulesetDiagnostic[],
): boolean | null {
  const field = readRequiredField(obj, key, basePath, diagnostics);
  if (!field.present) {
    return null;
  }
  if (typeof field.value !== "boolean") {
    pushDiag(
      diagnostics,
      "INVALID_TYPE",
      field.path,
      `Expected boolean at "${field.path}"`,
    );
    return null;
  }
  return field.value;
}

function readSafeInteger(
  obj: PlainRecord,
  key: string,
  basePath: string,
  diagnostics: RulesetDiagnostic[],
): number | null {
  const field = readRequiredField(obj, key, basePath, diagnostics);
  if (!field.present) {
    return null;
  }
  if (typeof field.value !== "number" || !Number.isSafeInteger(field.value)) {
    pushDiag(
      diagnostics,
      "INVALID_TYPE",
      field.path,
      `Expected safe integer at "${field.path}"`,
    );
    return null;
  }
  return field.value === 0 ? 0 : field.value;
}

function readEnum<T extends string>(
  obj: PlainRecord,
  key: string,
  allowed: readonly T[],
  basePath: string,
  diagnostics: RulesetDiagnostic[],
): T | null {
  const field = readRequiredField(obj, key, basePath, diagnostics);
  if (!field.present) {
    return null;
  }
  if (typeof field.value !== "string") {
    pushDiag(
      diagnostics,
      "INVALID_TYPE",
      field.path,
      `Expected string at "${field.path}"`,
    );
    return null;
  }
  if (!(allowed as readonly string[]).includes(field.value)) {
    pushDiag(
      diagnostics,
      "INVALID_ENUM",
      field.path,
      `Invalid value ${JSON.stringify(field.value)} at "${field.path}"; expected one of: ${allowed.join(", ")}`,
    );
    return null;
  }
  return field.value as T;
}

function readLiteral<T extends string | number>(
  obj: PlainRecord,
  key: string,
  expected: T,
  basePath: string,
  diagnostics: RulesetDiagnostic[],
): T | null {
  const field = readRequiredField(obj, key, basePath, diagnostics);
  if (!field.present) {
    return null;
  }
  if (field.value !== expected) {
    pushDiag(
      diagnostics,
      "INVALID_LITERAL",
      field.path,
      `Expected ${JSON.stringify(expected)} at "${field.path}"`,
    );
    return null;
  }
  return expected;
}

function readUniqueEnumArray<T extends string>(
  obj: PlainRecord,
  key: string,
  allowed: readonly T[],
  basePath: string,
  diagnostics: RulesetDiagnostic[],
): readonly T[] | null {
  const field = readRequiredField(obj, key, basePath, diagnostics);
  if (!field.present) {
    return null;
  }
  if (!Array.isArray(field.value)) {
    pushDiag(
      diagnostics,
      "INVALID_TYPE",
      field.path,
      `Expected array at "${field.path}"`,
    );
    return null;
  }

  const allowedSet = new Set<string>(allowed);
  const seen = new Set<string>();
  const result: T[] = [];
  let valid = true;

  for (let i = 0; i < field.value.length; i += 1) {
    const itemPath = `${field.path}[${i}]`;
    const descriptor = Object.getOwnPropertyDescriptor(field.value, String(i));
    if (descriptor !== undefined && !("value" in descriptor)) {
      pushDiag(
        diagnostics,
        "FUNCTION_NOT_ALLOWED",
        itemPath,
        `Accessor properties are not allowed at "${itemPath}"`,
      );
      valid = false;
      continue;
    }
    const item: unknown = descriptor?.value;
    if (typeof item === "function") {
      pushDiag(
        diagnostics,
        "FUNCTION_NOT_ALLOWED",
        itemPath,
        `Functions/callbacks are not allowed at "${itemPath}"`,
      );
      valid = false;
      continue;
    }
    if (typeof item !== "string") {
      pushDiag(
        diagnostics,
        "INVALID_TYPE",
        itemPath,
        `Expected string at "${itemPath}"`,
      );
      valid = false;
      continue;
    }
    if (!allowedSet.has(item)) {
      pushDiag(
        diagnostics,
        "INVALID_ENUM",
        itemPath,
        `Invalid value ${JSON.stringify(item)} at "${itemPath}"; expected one of: ${allowed.join(", ")}`,
      );
      valid = false;
      continue;
    }
    if (seen.has(item)) {
      pushDiag(
        diagnostics,
        "DUPLICATE_ENTRY",
        itemPath,
        `Duplicate entry ${JSON.stringify(item)} in "${field.path}"`,
      );
      valid = false;
      continue;
    }
    seen.add(item);
    result.push(item as T);
  }

  return valid ? result : null;
}

export function validateRulesetSpec(input: unknown): RulesetValidationResult {
  const diagnostics: RulesetDiagnostic[] = [];

  if (typeof input === "function") {
    pushDiag(
      diagnostics,
      "FUNCTION_NOT_ALLOWED",
      "",
      "Ruleset spec must be a plain object, not a function",
    );
    return { ok: false, diagnostics };
  }

  if (!isPlainObject(input)) {
    pushDiag(
      diagnostics,
      "INVALID_ROOT",
      "",
      "Ruleset spec must be a plain object",
    );
    return { ok: false, diagnostics };
  }

  checkUnknownKeys(input, ROOT_KEYS, "", diagnostics);

  // schema
  const schemaField = readRequiredField(input, "schema", "", diagnostics);
  const schemaValid =
    schemaField.present && schemaField.value === RULESET_SPEC_SCHEMA;
  if (schemaField.present && !schemaValid) {
    pushDiag(
      diagnostics,
      "INVALID_SCHEMA",
      "schema",
      `Expected schema ${JSON.stringify(RULESET_SPEC_SCHEMA)}`,
    );
  }

  // id
  let id: string | null = null;
  const idField = readRequiredField(input, "id", "", diagnostics);
  if (idField.present) {
    if (typeof idField.value !== "string") {
      pushDiag(diagnostics, "INVALID_TYPE", "id", 'Expected string at "id"');
    } else if (
      idField.value.length === 0 ||
      !ID_SLUG_PATTERN.test(idField.value)
    ) {
      pushDiag(
        diagnostics,
        "INVALID_ID",
        "id",
        'Field "id" must be a non-empty lowercase slug matching /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/',
      );
    } else {
      id = idField.value;
    }
  }

  // deckSize
  let deckSize: DeckSize | null = null;
  const deckSizeField = readRequiredField(input, "deckSize", "", diagnostics);
  if (deckSizeField.present) {
    if (deckSizeField.value === 40 || deckSizeField.value === 48) {
      deckSize = deckSizeField.value;
    } else {
      pushDiag(
        diagnostics,
        "INVALID_ENUM",
        "deckSize",
        'Field "deckSize" must be 40 or 48',
      );
    }
  }

  // solos
  let solos: RulesetSolosSpecV3 | null = null;
  const solosObj = readPlainSection(
    input,
    "solos",
    SOLOS_KEYS,
    "",
    diagnostics,
  );
  if (solosObj) {
    const enabledFamilies = readUniqueEnumArray<SoloFamilyV3>(
      solosObj,
      "enabledFamilies",
      SOLO_FAMILIES,
      "solos",
      diagnostics,
    );
    const reservationPrecedence = readUniqueEnumArray<ReservationKindV3>(
      solosObj,
      "reservationPrecedence",
      RESERVATION_KINDS,
      "solos",
      diagnostics,
    );
    const soloLeader = readEnum<SoloLeaderV3>(
      solosObj,
      "soloLeader",
      SOLO_LEADERS,
      "solos",
      diagnostics,
    );

    let precedenceComplete = true;
    if (reservationPrecedence !== null) {
      const presentSet = new Set<string>(reservationPrecedence);
      for (const requiredKind of RESERVATION_KINDS) {
        if (!presentSet.has(requiredKind)) {
          precedenceComplete = false;
          pushDiag(
            diagnostics,
            "MISSING_PRECEDENCE_KIND",
            "solos.reservationPrecedence",
            `Missing required reservation kind "${requiredKind}" in "solos.reservationPrecedence"`,
          );
        }
      }
    }

    if (
      enabledFamilies !== null &&
      reservationPrecedence !== null &&
      precedenceComplete &&
      soloLeader !== null
    ) {
      solos = {
        enabledFamilies: [...enabledFamilies].sort(compareCodeUnits),
        reservationPrecedence: [...reservationPrecedence],
        soloLeader,
      };
    }
  }

  // hochzeit
  let hochzeit: RulesetHochzeitSpecV3 | null = null;
  const hochzeitObj = readPlainSection(
    input,
    "hochzeit",
    HOCHZEIT_KEYS,
    "",
    diagnostics,
  );
  if (hochzeitObj) {
    const enabled = readBoolean(
      hochzeitObj,
      "enabled",
      "hochzeit",
      diagnostics,
    );
    const findingRule = readEnum<HochzeitFindingRuleV3>(
      hochzeitObj,
      "findingRule",
      HOCHZEIT_FINDING_RULES,
      "hochzeit",
      diagnostics,
    );
    const clarificationMaxTrick = readSafeInteger(
      hochzeitObj,
      "clarificationMaxTrick",
      "hochzeit",
      diagnostics,
    );
    const unresolvedFallback = readEnum<HochzeitUnresolvedFallbackV3>(
      hochzeitObj,
      "unresolvedFallback",
      HOCHZEIT_UNRESOLVED_FALLBACKS,
      "hochzeit",
      diagnostics,
    );
    const silentSoloEnabled = readBoolean(
      hochzeitObj,
      "silentSoloEnabled",
      "hochzeit",
      diagnostics,
    );

    if (
      enabled !== null &&
      findingRule !== null &&
      clarificationMaxTrick !== null &&
      unresolvedFallback !== null &&
      silentSoloEnabled !== null
    ) {
      hochzeit = {
        enabled,
        findingRule,
        clarificationMaxTrick,
        unresolvedFallback,
        silentSoloEnabled,
      };
    }
  }

  // armut
  let armut: RulesetArmutSpecV3 | null = null;
  const armutObj = readPlainSection(
    input,
    "armut",
    ARMUT_KEYS,
    "",
    diagnostics,
  );
  if (armutObj) {
    const enabled = readBoolean(armutObj, "enabled", "armut", diagnostics);
    const maxTrumpsToDeclare = readSafeInteger(
      armutObj,
      "maxTrumpsToDeclare",
      "armut",
      diagnostics,
    );
    const exchangeCount = readSafeInteger(
      armutObj,
      "exchangeCount",
      "armut",
      diagnostics,
    );
    const mustOfferAllTrumps = readBoolean(
      armutObj,
      "mustOfferAllTrumps",
      "armut",
      diagnostics,
    );
    const noAcceptanceOutcome = readEnum<ArmutNoAcceptanceOutcomeV3>(
      armutObj,
      "noAcceptanceOutcome",
      ARMUT_NO_ACCEPTANCE_OUTCOMES,
      "armut",
      diagnostics,
    );

    if (
      enabled !== null &&
      maxTrumpsToDeclare !== null &&
      exchangeCount !== null &&
      mustOfferAllTrumps !== null &&
      noAcceptanceOutcome !== null
    ) {
      armut = {
        enabled,
        maxTrumpsToDeclare,
        exchangeCount,
        mustOfferAllTrumps,
        noAcceptanceOutcome,
      };
    }
  }

  // trump
  let trump: RulesetTrumpSpecV3 | null = null;
  const trumpObj = readPlainSection(
    input,
    "trump",
    TRUMP_KEYS,
    "",
    diagnostics,
  );
  if (trumpObj) {
    const dulleTieMode = readEnum<DulleTieModeV3>(
      trumpObj,
      "dulleTieMode",
      DULLE_TIE_MODES,
      "trump",
      diagnostics,
    );
    const normalTrumpSuit = readLiteral(
      trumpObj,
      "normalTrumpSuit",
      "D",
      "trump",
      diagnostics,
    );

    if (dulleTieMode !== null && normalTrumpSuit !== null) {
      trump = {
        dulleTieMode,
        normalTrumpSuit,
      };
    }
  }

  // promotions
  let promotions: RulesetPromotionsSpecV3 | null = null;
  const promotionsObj = readPlainSection(
    input,
    "promotions",
    PROMOTIONS_KEYS,
    "",
    diagnostics,
  );
  if (promotionsObj) {
    const schweineEnabled = readBoolean(
      promotionsObj,
      "schweineEnabled",
      "promotions",
      diagnostics,
    );
    const schweineTiming = readEnum<SchweineTimingV3>(
      promotionsObj,
      "schweineTiming",
      SCHWEINE_TIMINGS,
      "promotions",
      diagnostics,
    );
    const superschweineEnabled = readBoolean(
      promotionsObj,
      "superschweineEnabled",
      "promotions",
      diagnostics,
    );
    const schweineInSolo = readBoolean(
      promotionsObj,
      "schweineInSolo",
      "promotions",
      diagnostics,
    );

    if (
      schweineEnabled !== null &&
      schweineTiming !== null &&
      superschweineEnabled !== null &&
      schweineInSolo !== null
    ) {
      promotions = {
        schweineEnabled,
        schweineTiming,
        superschweineEnabled,
        schweineInSolo,
      };
    }
  }

  // announcements
  let announcements: RulesetAnnouncementsSpecV3 | null = null;
  const announcementsObj = readPlainSection(
    input,
    "announcements",
    ANNOUNCEMENTS_KEYS,
    "",
    diagnostics,
  );
  if (announcementsObj) {
    const enabled = readBoolean(
      announcementsObj,
      "enabled",
      "announcements",
      diagnostics,
    );
    const reKontraMinCards = readSafeInteger(
      announcementsObj,
      "reKontraMinCards",
      "announcements",
      diagnostics,
    );
    const no90MinCards = readSafeInteger(
      announcementsObj,
      "no90MinCards",
      "announcements",
      diagnostics,
    );
    const no60MinCards = readSafeInteger(
      announcementsObj,
      "no60MinCards",
      "announcements",
      diagnostics,
    );
    const no30MinCards = readSafeInteger(
      announcementsObj,
      "no30MinCards",
      "announcements",
      diagnostics,
    );
    const schwarzMinCards = readSafeInteger(
      announcementsObj,
      "schwarzMinCards",
      "announcements",
      diagnostics,
    );
    const hochzeitShiftRule = readEnum<HochzeitShiftRuleV3>(
      announcementsObj,
      "hochzeitShiftRule",
      HOCHZEIT_SHIFT_RULES,
      "announcements",
      diagnostics,
    );
    const pflichtansageOnNo90 = readBoolean(
      announcementsObj,
      "pflichtansageOnNo90",
      "announcements",
      diagnostics,
    );

    if (
      enabled !== null &&
      reKontraMinCards !== null &&
      no90MinCards !== null &&
      no60MinCards !== null &&
      no30MinCards !== null &&
      schwarzMinCards !== null &&
      hochzeitShiftRule !== null &&
      pflichtansageOnNo90 !== null
    ) {
      announcements = {
        enabled,
        reKontraMinCards,
        no90MinCards,
        no60MinCards,
        no30MinCards,
        schwarzMinCards,
        hochzeitShiftRule,
        pflichtansageOnNo90,
      };
    }
  }

  // scoring
  let scoring: RulesetScoringSpecV3 | null = null;
  const scoringObj = readPlainSection(
    input,
    "scoring",
    SCORING_KEYS,
    "",
    diagnostics,
  );
  if (scoringObj) {
    let specials: RulesetScoringSpecialsSpecV3 | null = null;
    const specialsObj = readPlainSection(
      scoringObj,
      "specials",
      SCORING_SPECIALS_KEYS,
      "scoring",
      diagnostics,
    );
    if (specialsObj) {
      const fuchsGefangen = readBoolean(
        specialsObj,
        "fuchsGefangen",
        "scoring.specials",
        diagnostics,
      );
      const doppelkopf = readBoolean(
        specialsObj,
        "doppelkopf",
        "scoring.specials",
        diagnostics,
      );
      const karlchen = readBoolean(
        specialsObj,
        "karlchen",
        "scoring.specials",
        diagnostics,
      );
      const karlchenGefangen = readBoolean(
        specialsObj,
        "karlchenGefangen",
        "scoring.specials",
        diagnostics,
      );
      if (
        fuchsGefangen !== null &&
        doppelkopf !== null &&
        karlchen !== null &&
        karlchenGefangen !== null
      ) {
        specials = {
          fuchsGefangen,
          doppelkopf,
          karlchen,
          karlchenGefangen,
        };
      }
    }

    const specialsInSolo = readBoolean(
      scoringObj,
      "specialsInSolo",
      "scoring",
      diagnostics,
    );
    const againstTheOldBonus = readBoolean(
      scoringObj,
      "againstTheOldBonus",
      "scoring",
      diagnostics,
    );
    const tie120Winner = readEnum<Tie120WinnerV3>(
      scoringObj,
      "tie120Winner",
      TIE_120_WINNERS,
      "scoring",
      diagnostics,
    );
    const soloMultiplier = readLiteral(
      scoringObj,
      "soloMultiplier",
      3,
      "scoring",
      diagnostics,
    );

    if (
      specials !== null &&
      specialsInSolo !== null &&
      againstTheOldBonus !== null &&
      tie120Winner !== null &&
      soloMultiplier !== null
    ) {
      scoring = {
        specials,
        specialsInSolo,
        againstTheOldBonus,
        tie120Winner,
        soloMultiplier,
      };
    }
  }

  // redeals
  let redeals: RulesetRedealsSpecV3 | null = null;
  const redealsObj = readPlainSection(
    input,
    "redeals",
    REDEALS_KEYS,
    "",
    diagnostics,
  );
  if (redealsObj) {
    const fiveNinesThrow = readBoolean(
      redealsObj,
      "fiveNinesThrow",
      "redeals",
      diagnostics,
    );
    const fiveKingsThrow = readBoolean(
      redealsObj,
      "fiveKingsThrow",
      "redeals",
      diagnostics,
    );
    const noTrumpThrow = readBoolean(
      redealsObj,
      "noTrumpThrow",
      "redeals",
      diagnostics,
    );

    if (
      fiveNinesThrow !== null &&
      fiveKingsThrow !== null &&
      noTrumpThrow !== null
    ) {
      redeals = {
        fiveNinesThrow,
        fiveKingsThrow,
        noTrumpThrow,
      };
    }
  }

  // session
  let session: RulesetSessionSpecV3 | null = null;
  const sessionObj = readPlainSection(
    input,
    "session",
    SESSION_KEYS,
    "",
    diagnostics,
  );
  if (sessionObj) {
    const bockEnabled = readBoolean(
      sessionObj,
      "bockEnabled",
      "session",
      diagnostics,
    );
    const pflichtsoloEnabled = readBoolean(
      sessionObj,
      "pflichtsoloEnabled",
      "session",
      diagnostics,
    );
    const dealerRotation = readEnum<DealerRotationV3>(
      sessionObj,
      "dealerRotation",
      DEALER_ROTATIONS,
      "session",
      diagnostics,
    );

    if (
      bockEnabled !== null &&
      pflichtsoloEnabled !== null &&
      dealerRotation !== null
    ) {
      session = {
        bockEnabled,
        pflichtsoloEnabled,
        dealerRotation,
      };
    }
  }

  // Semantic cross-field checks
  const cardsPerSeat = deckSize === null ? null : deckSize === 48 ? 12 : 10;
  const tricksPerHand = cardsPerSeat;

  if (promotions !== null) {
    if (promotions.superschweineEnabled && !promotions.schweineEnabled) {
      pushDiag(
        diagnostics,
        "INCOMPATIBLE_COMBINATION",
        "promotions.superschweineEnabled",
        "Superschweine cannot be enabled when Schweine are disabled",
      );
    }
    if (promotions.superschweineEnabled && deckSize === 40) {
      pushDiag(
        diagnostics,
        "INCOMPATIBLE_COMBINATION",
        "promotions.superschweineEnabled",
        "Superschweine (Diamond 9s) cannot be enabled with a 40-card no-nines deck",
      );
    }
    if (
      promotions.schweineEnabled &&
      promotions.schweineTiming === "disabled"
    ) {
      pushDiag(
        diagnostics,
        "INCOMPATIBLE_COMBINATION",
        "promotions.schweineTiming",
        'Field "promotions.schweineTiming" cannot be "disabled" when Schweine are enabled',
      );
    }
    if (
      !promotions.schweineEnabled &&
      promotions.schweineTiming !== "disabled"
    ) {
      pushDiag(
        diagnostics,
        "INCOMPATIBLE_COMBINATION",
        "promotions.schweineTiming",
        'Field "promotions.schweineTiming" must be "disabled" when Schweine are disabled',
      );
    }
    if (!promotions.schweineEnabled && promotions.schweineInSolo) {
      pushDiag(
        diagnostics,
        "INCOMPATIBLE_COMBINATION",
        "promotions.schweineInSolo",
        "schweineInSolo cannot be enabled when Schweine are disabled",
      );
    }
  }

  if (
    session !== null &&
    solos !== null &&
    session.pflichtsoloEnabled &&
    solos.enabledFamilies.length === 0
  ) {
    pushDiag(
      diagnostics,
      "INCOMPATIBLE_COMBINATION",
      "session.pflichtsoloEnabled",
      "pflichtsoloEnabled cannot be enabled when solos.enabledFamilies is empty",
    );
  }

  if (redeals !== null && deckSize === 40 && redeals.fiveNinesThrow) {
    pushDiag(
      diagnostics,
      "INCOMPATIBLE_COMBINATION",
      "redeals.fiveNinesThrow",
      "fiveNinesThrow cannot be enabled with a 40-card no-nines deck",
    );
  }

  if (hochzeit !== null && tricksPerHand !== null) {
    if (
      hochzeit.clarificationMaxTrick < 1 ||
      hochzeit.clarificationMaxTrick >= tricksPerHand
    ) {
      pushDiag(
        diagnostics,
        "INVALID_RANGE",
        "hochzeit.clarificationMaxTrick",
        `Field "hochzeit.clarificationMaxTrick" must be in range [1, ${tricksPerHand - 1}]`,
      );
    }
  }

  if (armut !== null && cardsPerSeat !== null) {
    if (armut.enabled) {
      if (armut.exchangeCount < 1 || armut.exchangeCount >= cardsPerSeat) {
        pushDiag(
          diagnostics,
          "INVALID_RANGE",
          "armut.exchangeCount",
          `Field "armut.exchangeCount" must be in range [1, ${cardsPerSeat - 1}] when Armut is enabled`,
        );
      }
      if (
        armut.maxTrumpsToDeclare < 0 ||
        armut.maxTrumpsToDeclare > armut.exchangeCount
      ) {
        pushDiag(
          diagnostics,
          "INVALID_RANGE",
          "armut.maxTrumpsToDeclare",
          `Field "armut.maxTrumpsToDeclare" must be in range [0, ${armut.exchangeCount}] when Armut is enabled`,
        );
      }
    } else {
      if (armut.exchangeCount < 0 || armut.exchangeCount >= cardsPerSeat) {
        pushDiag(
          diagnostics,
          "INVALID_RANGE",
          "armut.exchangeCount",
          `Field "armut.exchangeCount" must be in range [0, ${cardsPerSeat - 1}]`,
        );
      }
      if (
        armut.maxTrumpsToDeclare < 0 ||
        armut.maxTrumpsToDeclare > cardsPerSeat
      ) {
        pushDiag(
          diagnostics,
          "INVALID_RANGE",
          "armut.maxTrumpsToDeclare",
          `Field "armut.maxTrumpsToDeclare" must be in range [0, ${cardsPerSeat}]`,
        );
      }
    }
  }

  if (announcements !== null && cardsPerSeat !== null) {
    const thresholds: readonly (readonly [string, number])[] = [
      ["reKontraMinCards", announcements.reKontraMinCards],
      ["no90MinCards", announcements.no90MinCards],
      ["no60MinCards", announcements.no60MinCards],
      ["no30MinCards", announcements.no30MinCards],
      ["schwarzMinCards", announcements.schwarzMinCards],
    ];

    if (announcements.enabled) {
      for (const [name, value] of thresholds) {
        if (value < 1 || value > cardsPerSeat) {
          pushDiag(
            diagnostics,
            "INVALID_RANGE",
            `announcements.${name}`,
            `Field "announcements.${name}" must be in range [1, ${cardsPerSeat}] when announcements are enabled`,
          );
        }
      }
      for (let i = 1; i < thresholds.length; i += 1) {
        const [prevName, prevVal] = thresholds[i - 1]!;
        const [currName, currVal] = thresholds[i]!;
        if (currVal > prevVal) {
          pushDiag(
            diagnostics,
            "INVALID_THRESHOLD_ORDER",
            `announcements.${currName}`,
            `Field "announcements.${currName}" (${currVal}) cannot exceed "announcements.${prevName}" (${prevVal})`,
          );
        }
      }
    } else {
      for (const [name, value] of thresholds) {
        if (value < 0 || value > cardsPerSeat) {
          pushDiag(
            diagnostics,
            "INVALID_RANGE",
            `announcements.${name}`,
            `Field "announcements.${name}" must be in range [0, ${cardsPerSeat}]`,
          );
        }
      }
    }
  }

  if (
    diagnostics.length > 0 ||
    !schemaValid ||
    id === null ||
    deckSize === null ||
    solos === null ||
    hochzeit === null ||
    armut === null ||
    trump === null ||
    promotions === null ||
    announcements === null ||
    scoring === null ||
    redeals === null ||
    session === null
  ) {
    return { ok: false, diagnostics };
  }

  const canonicalSpec: RulesetSpecV3 = {
    schema: RULESET_SPEC_SCHEMA,
    id,
    deckSize,
    solos,
    hochzeit,
    armut,
    trump,
    promotions,
    announcements,
    scoring,
    redeals,
    session,
  };

  return { ok: true, spec: canonicalSpec };
}
