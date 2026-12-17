import type { ContractKindV3, TrickStateV3 } from "../cards/types";
import type { Seat, SeatUtility } from "../engine/contracts/core";
import { SEATS } from "../prng/deal";
import { cardTypeOf } from "../prng/deck";
import type {
  PartyAnnouncementsV3,
  PartyV3,
  ResolvedPartiesV3,
  ScoreComponentKindV3,
  ScoreComponentV3,
  SettlementInputV3,
  SettlementResultV3,
  WinnerV3,
} from "./types";

export const DEFAULT_FORFEIT_POINTS = 4;

type AbsageLevel = "no_90" | "no_60" | "no_30" | "schwarz";

export function emptyPartyAnnouncements(): PartyAnnouncementsV3 {
  return Object.freeze({
    announced: false,
    no90: false,
    no60: false,
    no30: false,
    schwarz: false,
  });
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function assertValidSeat(seat: Seat, label: string): void {
  if (seat !== 0 && seat !== 1 && seat !== 2 && seat !== 3) {
    throw new RangeError(`Invalid ${label}: ${String(seat)}`);
  }
}

function validateParties(parties: ResolvedPartiesV3): {
  isSolo: boolean;
  partyBySeat: Readonly<Record<Seat, PartyV3>>;
} {
  const seen = new Set<Seat>();
  const map: Record<Seat, PartyV3> = {
    0: "kontra",
    1: "kontra",
    2: "kontra",
    3: "kontra",
  };

  for (const seat of parties.re) {
    assertValidSeat(seat, "re seat");
    if (seen.has(seat)) {
      throw new RangeError(`Duplicate seat in resolved parties: ${seat}`);
    }
    seen.add(seat);
    map[seat] = "re";
  }

  for (const seat of parties.kontra) {
    assertValidSeat(seat, "kontra seat");
    if (seen.has(seat)) {
      throw new RangeError(`Duplicate seat in resolved parties: ${seat}`);
    }
    seen.add(seat);
    map[seat] = "kontra";
  }

  if (seen.size !== SEATS.length) {
    throw new RangeError(
      `Resolved parties must partition all 4 seats (received ${seen.size})`,
    );
  }

  const is2v2 =
    parties.re.length === 2 &&
    parties.kontra.length === 2 &&
    parties.soloSeat === null;
  const is1v3 =
    parties.re.length === 1 &&
    parties.kontra.length === 3 &&
    parties.soloSeat === parties.re[0];

  if (!is2v2 && !is1v3) {
    throw new RangeError(
      `Invalid resolved parties: expected 2v2 (soloSeat=null) or 1v3 (soloSeat=re[0]), got re=${parties.re.length}, kontra=${parties.kontra.length}, soloSeat=${String(parties.soloSeat)}`,
    );
  }

  return {
    isSolo: is1v3,
    partyBySeat: map,
  };
}

function deepestAbsage(ann: PartyAnnouncementsV3): AbsageLevel | null {
  if (ann.schwarz) return "schwarz";
  if (ann.no30) return "no_30";
  if (ann.no60) return "no_60";
  if (ann.no90) return "no_90";
  return null;
}

function fulfillsAbsage(
  absage: AbsageLevel,
  opponentEyes: number,
  opponentTrickCount: number,
): boolean {
  switch (absage) {
    case "no_90":
      return opponentEyes < 90;
    case "no_60":
      return opponentEyes < 60;
    case "no_30":
      return opponentEyes < 30;
    case "schwarz":
      return opponentTrickCount === 0;
  }
}

function determineWinner(
  reEyes: number,
  kontraEyes: number,
  reTrickCount: number,
  kontraTrickCount: number,
  reAnn: PartyAnnouncementsV3,
  koAnn: PartyAnnouncementsV3,
  tie120Winner: "kontra" | "kontra_unless_no_announcements",
): WinnerV3 {
  const reAbsage = deepestAbsage(reAnn);
  const koAbsage = deepestAbsage(koAnn);

  if (reAbsage !== null || koAbsage !== null) {
    const reMet =
      reAbsage !== null
        ? fulfillsAbsage(reAbsage, kontraEyes, kontraTrickCount)
        : null;
    const koMet =
      koAbsage !== null ? fulfillsAbsage(koAbsage, reEyes, reTrickCount) : null;

    if (reAbsage !== null && koAbsage === null) {
      return reMet ? "re" : "kontra";
    }
    if (koAbsage !== null && reAbsage === null) {
      return koMet ? "kontra" : "re";
    }
    // Both sides made an Absage.
    if (reMet) return "re";
    if (koMet) return "kontra";
    return "draw";
  }

  // Neither side made an Absage.
  if (reEyes >= 121) {
    return "re";
  }
  if (reEyes < 120) {
    return "kontra";
  }

  // Exact 120:120 tie.
  if (reAnn.announced && !koAnn.announced) {
    return "kontra";
  }
  if (koAnn.announced && !reAnn.announced) {
    return "re";
  }
  if (!reAnn.announced && !koAnn.announced) {
    return "kontra";
  }

  // Both Re and Kontra announced without further Absagen at 120:120.
  return tie120Winner === "kontra" ? "kontra" : "draw";
}

function isDiamondTrumpContract(contract: ContractKindV3): boolean {
  if (contract.type === "solo") {
    return contract.family === "diamonds";
  }
  return true;
}

function isClubJackTrumpContract(contract: ContractKindV3): boolean {
  if (contract.type === "solo") {
    return contract.family !== "queens" && contract.family !== "fleischlos";
  }
  return true;
}

export function computeSeatUtility(
  netValue: number,
  parties: ResolvedPartiesV3,
  soloMultiplier: number,
): SeatUtility {
  const { isSolo } = validateParties(parties);
  const utility: Record<Seat, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };

  if (isSolo) {
    const soloSeat = parties.re[0]!;
    utility[soloSeat] = normalizeZero(soloMultiplier * netValue);
    for (const seat of parties.kontra) {
      utility[seat] = normalizeZero(-netValue);
    }
  } else {
    for (const seat of parties.re) {
      utility[seat] = normalizeZero(netValue);
    }
    for (const seat of parties.kontra) {
      utility[seat] = normalizeZero(-netValue);
    }
  }

  return Object.freeze(utility);
}

function addComponent(
  components: ScoreComponentV3[],
  kind: ScoreComponentKindV3,
  beneficiary: PartyV3,
  points: number,
  trickIndex?: number,
): void {
  if (trickIndex !== undefined) {
    components.push(
      Object.freeze({
        kind,
        beneficiary,
        points,
        trickIndex,
      }),
    );
  } else {
    components.push(
      Object.freeze({
        kind,
        beneficiary,
        points,
      }),
    );
  }
}

function summarizeTricks(
  tricks: readonly TrickStateV3[],
  partyBySeat: Readonly<Record<Seat, PartyV3>>,
  requireComplete: boolean,
): {
  reEyes: number;
  kontraEyes: number;
  reTrickCount: number;
  kontraTrickCount: number;
} {
  let reEyes = 0;
  let kontraEyes = 0;
  let reTrickCount = 0;
  let kontraTrickCount = 0;

  for (let i = 0; i < tricks.length; i++) {
    const trick = tricks[i]!;
    if (trick.winner === null) {
      if (requireComplete) {
        throw new RangeError(
          `Trick at index ${i} is incomplete (winner is null)`,
        );
      }
      continue;
    }
    assertValidSeat(trick.winner, `trick[${i}].winner`);
    if (requireComplete && trick.plays.length !== 4) {
      throw new RangeError(
        `Trick at index ${i} must have 4 plays (received ${trick.plays.length})`,
      );
    }
    const winnerParty = partyBySeat[trick.winner];
    if (winnerParty === "re") {
      reEyes += trick.points;
      reTrickCount += 1;
    } else {
      kontraEyes += trick.points;
      kontraTrickCount += 1;
    }
  }

  return { reEyes, kontraEyes, reTrickCount, kontraTrickCount };
}

export function settleHand(input: SettlementInputV3): SettlementResultV3 {
  const { rules, contract, parties, tricks, announcements, forfeit } = input;
  const { isSolo, partyBySeat } = validateParties(parties);
  const scoringSpec = rules.spec.scoring;

  // Handle forfeit settlement.
  if (forfeit !== undefined && forfeit !== null) {
    assertValidSeat(forfeit.forfeitingSeat, "forfeit.forfeitingSeat");
    const penaltyPoints = forfeit.penaltyPoints ?? DEFAULT_FORFEIT_POINTS;
    if (!Number.isInteger(penaltyPoints) || penaltyPoints <= 0) {
      throw new RangeError(
        `forfeit.penaltyPoints must be a positive integer (received ${String(penaltyPoints)})`,
      );
    }

    const { reEyes, kontraEyes, reTrickCount, kontraTrickCount } =
      summarizeTricks(tricks, partyBySeat, false);

    const forfeitingParty = partyBySeat[forfeit.forfeitingSeat];
    const winner: PartyV3 = forfeitingParty === "re" ? "kontra" : "re";
    const components: ScoreComponentV3[] = [];
    addComponent(components, "forfeit", winner, penaltyPoints);

    const rePoints = winner === "re" ? penaltyPoints : 0;
    const kontraPoints = winner === "kontra" ? penaltyPoints : 0;
    const netValue = normalizeZero(rePoints - kontraPoints);
    const utility = computeSeatUtility(
      netValue,
      parties,
      scoringSpec.soloMultiplier,
    );

    return Object.freeze({
      winner,
      reEyes,
      kontraEyes,
      reTrickCount,
      kontraTrickCount,
      rePoints,
      kontraPoints,
      netValue,
      isSolo,
      components: Object.freeze(components),
      utility,
    });
  }

  // Validate full hand completion.
  if (tricks.length !== rules.derived.tricksPerHand) {
    throw new RangeError(
      `Expected ${rules.derived.tricksPerHand} completed tricks (received ${tricks.length})`,
    );
  }

  const { reEyes, kontraEyes, reTrickCount, kontraTrickCount } =
    summarizeTricks(tricks, partyBySeat, true);

  if (reEyes + kontraEyes !== rules.derived.totalEyes) {
    throw new RangeError(
      `Total trick eyes must equal ${rules.derived.totalEyes} (received ${reEyes + kontraEyes})`,
    );
  }

  const reAnn = announcements.re;
  const koAnn = announcements.kontra;

  const winner = determineWinner(
    reEyes,
    kontraEyes,
    reTrickCount,
    kontraTrickCount,
    reAnn,
    koAnn,
    scoringSpec.tie120Winner,
  );

  const components: ScoreComponentV3[] = [];

  // 1. Game value points (only when there is a winner).
  if (winner !== "draw") {
    const loserEyes = winner === "re" ? kontraEyes : reEyes;
    const loserTricks = winner === "re" ? kontraTrickCount : reTrickCount;

    addComponent(components, "game_won", winner, 1);

    if (loserEyes < 90) {
      addComponent(components, "under_90", winner, 1);
    }
    if (loserEyes < 60) {
      addComponent(components, "under_60", winner, 1);
    }
    if (loserEyes < 30) {
      addComponent(components, "under_30", winner, 1);
    }
    if (loserTricks === 0) {
      addComponent(components, "schwarz", winner, 1);
    }

    // Announcement stakes awarded to the winner.
    if (reAnn.announced) {
      addComponent(components, "re_announced", winner, 2);
    }
    if (koAnn.announced) {
      addComponent(components, "kontra_announced", winner, 2);
    }

    if (reAnn.no90) {
      addComponent(components, "no_90_announced", winner, 1);
    }
    if (reAnn.no60) {
      addComponent(components, "no_60_announced", winner, 1);
    }
    if (reAnn.no30) {
      addComponent(components, "no_30_announced", winner, 1);
    }
    if (reAnn.schwarz) {
      addComponent(components, "schwarz_announced", winner, 1);
    }

    if (koAnn.no90) {
      addComponent(components, "no_90_announced", winner, 1);
    }
    if (koAnn.no60) {
      addComponent(components, "no_60_announced", winner, 1);
    }
    if (koAnn.no30) {
      addComponent(components, "no_30_announced", winner, 1);
    }
    if (koAnn.schwarz) {
      addComponent(components, "schwarz_announced", winner, 1);
    }

    // "Gegen die Alten" bonus.
    if (winner === "kontra" && !isSolo && scoringSpec.againstTheOldBonus) {
      addComponent(components, "against_the_old", "kontra", 1);
    }
  }

  // 2. Counter-thresholds (DDV §7.2.2) against opponent's Absagen.
  if (koAnn.no90 && reEyes >= 120) {
    addComponent(components, "counter_threshold_120", "re", 1);
  }
  if (koAnn.no60 && reEyes >= 90) {
    addComponent(components, "counter_threshold_90", "re", 1);
  }
  if (koAnn.no30 && reEyes >= 60) {
    addComponent(components, "counter_threshold_60", "re", 1);
  }
  if (koAnn.schwarz && reEyes >= 30) {
    addComponent(components, "counter_threshold_30", "re", 1);
  }

  if (reAnn.no90 && kontraEyes >= 120) {
    addComponent(components, "counter_threshold_120", "kontra", 1);
  }
  if (reAnn.no60 && kontraEyes >= 90) {
    addComponent(components, "counter_threshold_90", "kontra", 1);
  }
  if (reAnn.no30 && kontraEyes >= 60) {
    addComponent(components, "counter_threshold_60", "kontra", 1);
  }
  if (reAnn.schwarz && kontraEyes >= 30) {
    addComponent(components, "counter_threshold_30", "kontra", 1);
  }

  // 3. Special points (Sonderpunkte).
  const specialsAllowed = !isSolo || scoringSpec.specialsInSolo;
  if (specialsAllowed) {
    const { specials } = scoringSpec;
    const allowFuchs =
      specials.fuchsGefangen &&
      isDiamondTrumpContract(contract) &&
      input.schweineActive !== true;
    const allowDoppelkopf = specials.doppelkopf;
    const clubJackIsTrump = isClubJackTrumpContract(contract);
    const allowKarlchen = specials.karlchen && clubJackIsTrump;
    const allowKarlchenGefangen = specials.karlchenGefangen && clubJackIsTrump;

    for (const trick of tricks) {
      const winnerParty = partyBySeat[trick.winner!];

      if (allowFuchs) {
        for (const play of trick.plays) {
          if (
            cardTypeOf(play.card) === "DA" &&
            partyBySeat[play.seat] !== winnerParty
          ) {
            addComponent(
              components,
              "fuchs_gefangen",
              winnerParty,
              1,
              trick.trickIndex,
            );
          }
        }
      }

      if (allowDoppelkopf && trick.points >= 40) {
        addComponent(
          components,
          "doppelkopf",
          winnerParty,
          1,
          trick.trickIndex,
        );
      }
    }

    const finalTrick = tricks[tricks.length - 1]!;
    const finalWinnerParty = partyBySeat[finalTrick.winner!];

    if (allowKarlchen) {
      const winningPlay = finalTrick.plays.find(
        (p) => p.seat === finalTrick.winner,
      );
      if (winningPlay && cardTypeOf(winningPlay.card) === "CJ") {
        addComponent(
          components,
          "karlchen",
          finalWinnerParty,
          1,
          finalTrick.trickIndex,
        );
      }
    }

    if (allowKarlchenGefangen) {
      for (const play of finalTrick.plays) {
        if (
          cardTypeOf(play.card) === "CJ" &&
          partyBySeat[play.seat] !== finalWinnerParty
        ) {
          addComponent(
            components,
            "karlchen_gefangen",
            finalWinnerParty,
            1,
            finalTrick.trickIndex,
          );
        }
      }
    }
  }

  let rePoints = 0;
  let kontraPoints = 0;
  for (const component of components) {
    if (component.beneficiary === "re") {
      rePoints += component.points;
    } else {
      kontraPoints += component.points;
    }
  }

  const netValue = normalizeZero(rePoints - kontraPoints);
  const utility = computeSeatUtility(
    netValue,
    parties,
    scoringSpec.soloMultiplier,
  );

  return Object.freeze({
    winner,
    reEyes,
    kontraEyes,
    reTrickCount,
    kontraTrickCount,
    rePoints,
    kontraPoints,
    netValue,
    isSolo,
    components: Object.freeze(components),
    utility,
  });
}
