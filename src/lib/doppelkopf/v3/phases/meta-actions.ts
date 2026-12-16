import type { ContractKindV3 } from "../cards";
import type {
  LegalActionV3,
  MetaAction,
  PublicGameEvent,
  Seat,
} from "../engine/contracts";
import type {
  AnnouncementLevelV3,
  AnnouncementRecordV3,
  AuthoritativeHandStateV3,
  PhaseHandlerResultV3,
} from "../engine/kernel";
import type { PhysicalCardId, Suit } from "../prng";
import type { SoloFamilyV3 } from "../rules";

type PartyKind = "re" | "kontra";

const SUIT_SOLO_TRUMP_SUIT: Readonly<Partial<Record<SoloFamilyV3, Suit>>> = {
  clubs: "C",
  spades: "S",
  hearts: "H",
  diamonds: "D",
};

function hasAnnouncementLevel(
  records: readonly AnnouncementRecordV3[],
  level: AnnouncementLevelV3,
): boolean {
  for (let i = 0; i < records.length; i += 1) {
    if (records[i]!.level === level) {
      return true;
    }
  }
  return false;
}

function partyForSeat(
  state: AuthoritativeHandStateV3,
  seat: Seat,
): PartyKind | null {
  if (state.parties.type !== "resolved") {
    return null;
  }
  if (state.parties.re.includes(seat)) {
    return "re";
  }
  if (state.parties.kontra.includes(seat)) {
    return "kontra";
  }
  return null;
}

function promotionTrumpSuitForContract(
  state: AuthoritativeHandStateV3,
): Suit | null {
  const contract: ContractKindV3 | null = state.contract;
  if (contract === null) {
    return null;
  }
  if (
    contract.type === "normal" ||
    contract.type === "hochzeit" ||
    contract.type === "armut"
  ) {
    return state.definition.rules.spec.trump.normalTrumpSuit;
  }
  if (!state.definition.rules.spec.promotions.schweineInSolo) {
    return null;
  }
  return SUIT_SOLO_TRUMP_SUIT[contract.family] ?? null;
}

function handContainsCard(
  hand: readonly PhysicalCardId[],
  card: PhysicalCardId,
): boolean {
  return hand.includes(card);
}

function isSeatBeforeFirstCard(
  state: AuthoritativeHandStateV3,
  seat: Seat,
): boolean {
  return (
    state.hands[seat].length === state.definition.rules.derived.cardsPerSeat
  );
}

/**
 * Computes the minimum number of cards a seat must currently hold in hand
 * to declare the given announcement level, accounting for Hochzeit shift rules.
 */
export function effectiveAnnouncementMinCards(
  state: AuthoritativeHandStateV3,
  level: AnnouncementLevelV3,
): number {
  const { announcements } = state.definition.rules.spec;
  const windows = state.definition.rules.derived.announcementWindows;

  let baseMinCards: number;
  switch (level) {
    case "re":
    case "kontra":
      baseMinCards = windows.reKontraMinCards;
      break;
    case "no_90":
      baseMinCards = windows.no90MinCards;
      break;
    case "no_60":
      baseMinCards = windows.no60MinCards;
      break;
    case "no_30":
      baseMinCards = windows.no30MinCards;
      break;
    case "schwarz":
      baseMinCards = windows.schwarzMinCards;
      break;
  }

  if (
    announcements.hochzeitShiftRule === "by_clarification_trick" &&
    state.contract?.type === "hochzeit" &&
    state.hochzeit.clarified &&
    state.hochzeit.clarificationTrickIndex !== null
  ) {
    const shift = state.hochzeit.clarificationTrickIndex + 1;
    return Math.max(1, baseMinCards - shift);
  }

  return baseMinCards;
}

function checkAnnouncementEligibility(
  state: AuthoritativeHandStateV3,
  seat: Seat,
  level: AnnouncementLevelV3,
):
  | {
      readonly ok: true;
      readonly party: PartyKind;
      readonly impliesPartyAnnouncement: boolean;
    }
  | { readonly ok: false; readonly detail: string } {
  const announcementsSpec = state.definition.rules.spec.announcements;
  if (!announcementsSpec.enabled) {
    return { ok: false, detail: "Announcements are disabled by ruleset" };
  }

  if (state.parties.type !== "resolved") {
    return {
      ok: false,
      detail: "Announcements are not allowed before parties are resolved",
    };
  }

  const party = partyForSeat(state, seat);
  if (party === null) {
    return {
      ok: false,
      detail: `Seat ${seat} does not belong to a resolved party`,
    };
  }

  const partyRecords = state.announcements[party];

  if (level === "re") {
    if (party !== "re") {
      return {
        ok: false,
        detail: `Seat ${seat} is on Kontra and cannot announce "re"`,
      };
    }
    if (hasAnnouncementLevel(partyRecords, "re")) {
      return { ok: false, detail: 'Party "re" has already announced "re"' };
    }
  } else if (level === "kontra") {
    if (party !== "kontra") {
      return {
        ok: false,
        detail: `Seat ${seat} is on Re and cannot announce "kontra"`,
      };
    }
    if (hasAnnouncementLevel(partyRecords, "kontra")) {
      return {
        ok: false,
        detail: 'Party "kontra" has already announced "kontra"',
      };
    }
  } else if (level === "no_90") {
    if (hasAnnouncementLevel(partyRecords, "no_90")) {
      return {
        ok: false,
        detail: `Party "${party}" has already announced "no_90"`,
      };
    }
    const hasPartyBase = hasAnnouncementLevel(partyRecords, party);
    if (!hasPartyBase && !announcementsSpec.pflichtansageOnNo90) {
      return {
        ok: false,
        detail: `Party "${party}" must announce "${party}" before "no_90"`,
      };
    }
  } else if (level === "no_60") {
    if (hasAnnouncementLevel(partyRecords, "no_60")) {
      return {
        ok: false,
        detail: `Party "${party}" has already announced "no_60"`,
      };
    }
    if (!hasAnnouncementLevel(partyRecords, "no_90")) {
      return {
        ok: false,
        detail: `Party "${party}" must announce "no_90" before "no_60"`,
      };
    }
  } else if (level === "no_30") {
    if (hasAnnouncementLevel(partyRecords, "no_30")) {
      return {
        ok: false,
        detail: `Party "${party}" has already announced "no_30"`,
      };
    }
    if (!hasAnnouncementLevel(partyRecords, "no_60")) {
      return {
        ok: false,
        detail: `Party "${party}" must announce "no_60" before "no_30"`,
      };
    }
  } else if (level === "schwarz") {
    if (hasAnnouncementLevel(partyRecords, "schwarz")) {
      return {
        ok: false,
        detail: `Party "${party}" has already announced "schwarz"`,
      };
    }
    if (!hasAnnouncementLevel(partyRecords, "no_30")) {
      return {
        ok: false,
        detail: `Party "${party}" must announce "no_30" before "schwarz"`,
      };
    }
  }

  const minCards = effectiveAnnouncementMinCards(state, level);
  const cardsInHand = state.hands[seat].length;
  if (cardsInHand < minCards) {
    return {
      ok: false,
      detail: `Announcement "${level}" requires at least ${minCards} cards in hand, but seat ${seat} has ${cardsInHand}`,
    };
  }

  const impliesPartyAnnouncement =
    level === "no_90" && !hasAnnouncementLevel(partyRecords, party);

  return { ok: true, party, impliesPartyAnnouncement };
}

function checkDeclareSchweineEligibility(
  state: AuthoritativeHandStateV3,
  seat: Seat,
): { readonly ok: true } | { readonly ok: false; readonly detail: string } {
  const promotionsSpec = state.definition.rules.spec.promotions;
  if (
    !promotionsSpec.schweineEnabled ||
    promotionsSpec.schweineTiming === "disabled"
  ) {
    return { ok: false, detail: "Schweine are disabled by ruleset" };
  }

  if (state.promotions.schweineActive) {
    return { ok: false, detail: "Schweine have already been declared" };
  }

  const trumpSuit = promotionTrumpSuitForContract(state);
  if (trumpSuit === null) {
    return {
      ok: false,
      detail: "Schweine are not allowed for the active contract",
    };
  }

  if (
    promotionsSpec.schweineTiming === "before_first_card" &&
    !isSeatBeforeFirstCard(state, seat)
  ) {
    return {
      ok: false,
      detail:
        'Schweine with "before_first_card" timing must be declared before the seat plays its first card',
    };
  }

  const hand = state.hands[seat];
  const ace0 = `${trumpSuit}A#0` as PhysicalCardId;
  const ace1 = `${trumpSuit}A#1` as PhysicalCardId;
  if (!handContainsCard(hand, ace0) || !handContainsCard(hand, ace1)) {
    return {
      ok: false,
      detail: `Seat ${seat} must hold both ${ace0} and ${ace1} to declare Schweine`,
    };
  }

  return { ok: true };
}

function checkDeclareSuperschweineEligibility(
  state: AuthoritativeHandStateV3,
  seat: Seat,
): { readonly ok: true } | { readonly ok: false; readonly detail: string } {
  const promotionsSpec = state.definition.rules.spec.promotions;
  if (!promotionsSpec.superschweineEnabled) {
    return { ok: false, detail: "Superschweine are disabled by ruleset" };
  }

  if (!state.promotions.schweineActive) {
    return {
      ok: false,
      detail: "Superschweine require active Schweine first",
    };
  }

  if (state.promotions.superschweineActive) {
    return { ok: false, detail: "Superschweine have already been declared" };
  }

  const trumpSuit = promotionTrumpSuitForContract(state);
  if (trumpSuit === null) {
    return {
      ok: false,
      detail: "Superschweine are not allowed for the active contract",
    };
  }

  if (
    promotionsSpec.schweineTiming === "before_first_card" &&
    !isSeatBeforeFirstCard(state, seat)
  ) {
    return {
      ok: false,
      detail:
        'Superschweine with "before_first_card" timing must be declared before the seat plays its first card',
    };
  }

  const hand = state.hands[seat];
  const nine0 = `${trumpSuit}9#0` as PhysicalCardId;
  const nine1 = `${trumpSuit}9#1` as PhysicalCardId;
  if (!handContainsCard(hand, nine0) || !handContainsCard(hand, nine1)) {
    return {
      ok: false,
      detail: `Seat ${seat} must hold both ${nine0} and ${nine1} to declare Superschweine`,
    };
  }

  return { ok: true };
}

function computeNonPassMetaActions(
  state: AuthoritativeHandStateV3,
  seat: Seat,
): LegalActionV3[] {
  if (state.phase !== "play") {
    return [];
  }

  if (state.announcements.passedMetaSeats.includes(seat)) {
    return [];
  }

  const actions: LegalActionV3[] = [];

  const party = partyForSeat(state, seat);
  if (party !== null && state.definition.rules.spec.announcements.enabled) {
    const candidateLevels: readonly AnnouncementLevelV3[] = [
      party,
      "no_90",
      "no_60",
      "no_30",
      "schwarz",
    ];
    for (let i = 0; i < candidateLevels.length; i += 1) {
      const level = candidateLevels[i]!;
      if (checkAnnouncementEligibility(state, seat, level).ok) {
        actions.push({
          actionId: `meta:announce:${level}`,
          action: { type: "announce", announcement: level },
        });
      }
    }
  }

  if (checkDeclareSchweineEligibility(state, seat).ok) {
    actions.push({
      actionId: "meta:declare_schweine",
      action: { type: "declare_schweine" },
    });
  }

  if (checkDeclareSuperschweineEligibility(state, seat).ok) {
    actions.push({
      actionId: "meta:declare_superschweine",
      action: { type: "declare_superschweine" },
    });
  }

  return actions;
}

/**
 * Returns all legal meta actions (announcements, trump promotions, and explicit `meta_pass`)
 * for `seat` in the current play state. Returns `[]` when no non-pass meta actions exist
 * or when `seat` has already passed meta actions on this turn.
 */
export function legalMetaActionsForSeat(
  state: AuthoritativeHandStateV3,
  seat: Seat,
): readonly LegalActionV3[] {
  const nonPass = computeNonPassMetaActions(state, seat);
  if (nonPass.length === 0) {
    return Object.freeze([]);
  }
  nonPass.push({
    actionId: "meta:pass",
    action: { type: "meta_pass" },
  });
  return Object.freeze(nonPass);
}

/**
 * Returns true iff `seat` currently has at least one legal meta action available.
 */
export function hasAvailableMetaActions(
  state: AuthoritativeHandStateV3,
  seat: Seat,
): boolean {
  return computeNonPassMetaActions(state, seat).length > 0;
}

/**
 * Purely applies a `MetaAction` (`announce`, `declare_schweine`, `declare_superschweine`,
 * or `meta_pass`) for `seat` during the `"play"` phase.
 */
export function applyMetaAction(
  state: AuthoritativeHandStateV3,
  seat: Seat,
  action: MetaAction,
): PhaseHandlerResultV3 {
  if (state.phase !== "play") {
    return {
      accepted: false,
      reason: "wrong_phase",
      detail: `Meta action "${action.type}" is only allowed in phase "play", got "${state.phase}"`,
    };
  }

  if (seat !== state.activeSeat) {
    return {
      accepted: false,
      reason: "wrong_seat",
      detail: `Expected activeSeat ${String(state.activeSeat)}, got ${seat}`,
    };
  }

  if (state.announcements.passedMetaSeats.includes(seat)) {
    return {
      accepted: false,
      reason: "rule_violation",
      detail: `Seat ${seat} has already passed meta actions this turn`,
    };
  }

  switch (action.type) {
    case "announce": {
      const check = checkAnnouncementEligibility(
        state,
        seat,
        action.announcement,
      );
      if (!check.ok) {
        return {
          accepted: false,
          reason: "rule_violation",
          detail: check.detail,
        };
      }

      const trickIndex =
        state.currentTrick !== null
          ? state.currentTrick.trickIndex
          : state.tricks.length;
      const cardsRemaining = state.hands[seat].length;

      const addedRecords: AnnouncementRecordV3[] = [];
      if (check.impliesPartyAnnouncement) {
        addedRecords.push({
          seat,
          level: check.party,
          trickIndex,
          cardsRemaining,
        });
      }
      addedRecords.push({
        seat,
        level: action.announcement,
        trickIndex,
        cardsRemaining,
      });

      const nextAnnouncements = {
        re:
          check.party === "re"
            ? [...state.announcements.re, ...addedRecords]
            : [...state.announcements.re],
        kontra:
          check.party === "kontra"
            ? [...state.announcements.kontra, ...addedRecords]
            : [...state.announcements.kontra],
        passedMetaSeats: state.announcements.passedMetaSeats.filter(
          (s) => s !== seat,
        ),
      };

      const publicEvents: readonly PublicGameEvent[] = [
        {
          type: "announcement",
          seat,
          announcement: action.announcement,
        },
      ];

      return {
        accepted: true,
        nextState: {
          ...state,
          announcements: nextAnnouncements,
        },
        publicEvents,
      };
    }

    case "declare_schweine": {
      const check = checkDeclareSchweineEligibility(state, seat);
      if (!check.ok) {
        return {
          accepted: false,
          reason: "rule_violation",
          detail: check.detail,
        };
      }

      const publicEvents: readonly PublicGameEvent[] = [
        {
          type: "schweine_declared",
          seat,
          schweineType: "schweine",
        },
      ];

      return {
        accepted: true,
        nextState: {
          ...state,
          promotions: {
            ...state.promotions,
            schweineSeat: seat,
            schweineActive: true,
          },
        },
        publicEvents,
      };
    }

    case "declare_superschweine": {
      const check = checkDeclareSuperschweineEligibility(state, seat);
      if (!check.ok) {
        return {
          accepted: false,
          reason: "rule_violation",
          detail: check.detail,
        };
      }

      const publicEvents: readonly PublicGameEvent[] = [
        {
          type: "schweine_declared",
          seat,
          schweineType: "superschweine",
        },
      ];

      return {
        accepted: true,
        nextState: {
          ...state,
          promotions: {
            ...state.promotions,
            superschweineSeat: seat,
            superschweineActive: true,
          },
        },
        publicEvents,
      };
    }

    case "meta_pass": {
      const nonPass = computeNonPassMetaActions(state, seat);
      if (nonPass.length === 0) {
        return {
          accepted: false,
          reason: "rule_violation",
          detail: `Seat ${seat} has no available meta actions to pass`,
        };
      }

      const passedMetaSeats: Seat[] = [
        ...state.announcements.passedMetaSeats,
        seat,
      ].sort((a, b) => a - b);

      const publicEvents: readonly PublicGameEvent[] = [
        {
          type: "meta_pass",
          seat,
        },
      ];

      return {
        accepted: true,
        nextState: {
          ...state,
          announcements: {
            ...state.announcements,
            passedMetaSeats,
          },
        },
        publicEvents,
      };
    }
  }
}
