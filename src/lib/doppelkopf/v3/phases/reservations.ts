import {
  isTrump,
  type CardMechanicsContextV3,
  type ContractKindV3,
} from "../cards";
import type {
  GameActionV3,
  LegalActionV3,
  ReservationAction,
} from "../engine/contracts/actions";
import type { Seat } from "../engine/contracts/core";
import type { PublicGameEvent } from "../engine/contracts/events";
import type { PartyState } from "../engine/contracts/state";
import type {
  AuthoritativeHandStateV3,
  PhaseHandlerResultV3,
  PhaseHandlerV3,
  ReservationDecisionV3,
} from "../engine/kernel";
import {
  parsePhysicalCardId,
  seatOrderFrom,
  SEATS,
  type PhysicalCardId,
} from "../prng";
import type {
  CompiledRulesetV3,
  ReservationKindV3,
  SoloFamilyV3,
} from "../rules";

const CLUB_QUEEN_0: PhysicalCardId = "CQ#0";
const CLUB_QUEEN_1: PhysicalCardId = "CQ#1";

function normalTrumpContext(rules: CompiledRulesetV3): CardMechanicsContextV3 {
  return {
    contract: { type: "normal" },
    trumpConfig: rules.derived.trumpConfig,
    schweineActive: false,
    superschweineActive: false,
    isFinalTrick: false,
  };
}

function countNormalTrumps(
  hand: readonly PhysicalCardId[],
  rules: CompiledRulesetV3,
): number {
  const ctx = normalTrumpContext(rules);
  let count = 0;
  for (let i = 0; i < hand.length; i += 1) {
    if (isTrump(hand[i]!, ctx)) {
      count += 1;
    }
  }
  return count;
}

export function isSeatEligibleForThrow(
  hand: readonly PhysicalCardId[],
  rules: CompiledRulesetV3,
): boolean {
  if (!rules.derived.phases.throwEnabled) {
    return false;
  }

  const { fiveNinesThrow, fiveKingsThrow, noTrumpThrow } = rules.spec.redeals;

  if (fiveNinesThrow || fiveKingsThrow) {
    let nines = 0;
    let kings = 0;
    for (let i = 0; i < hand.length; i += 1) {
      const { rank } = parsePhysicalCardId(hand[i]!);
      if (rank === "9") {
        nines += 1;
      } else if (rank === "K") {
        kings += 1;
      }
    }
    if (fiveNinesThrow && nines >= 5) {
      return true;
    }
    if (fiveKingsThrow && kings >= 5) {
      return true;
    }
  }

  if (noTrumpThrow && countNormalTrumps(hand, rules) === 0) {
    return true;
  }

  return false;
}

export function isSeatEligibleForHochzeit(
  hand: readonly PhysicalCardId[],
  rules: CompiledRulesetV3,
): boolean {
  if (!rules.spec.hochzeit.enabled) {
    return false;
  }
  return hand.includes(CLUB_QUEEN_0) && hand.includes(CLUB_QUEEN_1);
}

export function isSeatEligibleForArmut(
  hand: readonly PhysicalCardId[],
  rules: CompiledRulesetV3,
): boolean {
  if (!rules.spec.armut.enabled) {
    return false;
  }
  return countNormalTrumps(hand, rules) <= rules.spec.armut.maxTrumpsToDeclare;
}

function isReservationAction(
  action: GameActionV3,
): action is ReservationAction {
  return (
    action.type === "reservation_pass" ||
    action.type === "throw" ||
    action.type === "hochzeit" ||
    action.type === "armut" ||
    action.type === "solo"
  );
}

function hasSeatDecided(
  decisions: readonly ReservationDecisionV3[],
  seat: Seat,
): boolean {
  for (let i = 0; i < decisions.length; i += 1) {
    if (decisions[i]!.seat === seat) {
      return true;
    }
  }
  return false;
}

function otherSeatsSorted(seat: Seat): readonly Seat[] {
  const others: Seat[] = [];
  for (let i = 0; i < SEATS.length; i += 1) {
    const candidate = SEATS[i]!;
    if (candidate !== seat) {
      others.push(candidate);
    }
  }
  return others;
}

function reservationKindForAction(
  action: ReservationAction,
): ReservationKindV3 | null {
  switch (action.type) {
    case "reservation_pass":
      return null;
    case "throw":
      return "throw";
    case "solo":
      return "lustsolo";
    case "armut":
      return "armut";
    case "hochzeit":
      return "hochzeit";
  }
}

function resolveWinningDecision(
  decisions: readonly ReservationDecisionV3[],
  order: readonly [Seat, Seat, Seat, Seat],
  rules: CompiledRulesetV3,
): {
  readonly decision: ReservationDecisionV3;
  readonly kind: ReservationKindV3;
} | null {
  const precedenceRank = rules.derived.reservationPrecedenceRank;

  let winner: ReservationDecisionV3 | null = null;
  let winnerKind: ReservationKindV3 | null = null;
  let winnerRank = Number.POSITIVE_INFINITY;
  let winnerOrderIndex = Number.POSITIVE_INFINITY;

  for (let i = 0; i < decisions.length; i += 1) {
    const decision = decisions[i]!;
    const kind = reservationKindForAction(decision.action);
    if (kind === null) {
      continue;
    }

    const rank = precedenceRank[kind];
    const orderIndex = order.indexOf(decision.seat);

    if (
      rank < winnerRank ||
      (rank === winnerRank && orderIndex < winnerOrderIndex)
    ) {
      winner = decision;
      winnerKind = kind;
      winnerRank = rank;
      winnerOrderIndex = orderIndex;
    }
  }

  if (winner === null || winnerKind === null) {
    return null;
  }

  return { decision: winner, kind: winnerKind };
}

function legalActions(
  state: AuthoritativeHandStateV3,
): readonly LegalActionV3[] {
  if (state.phase !== "reservations" || state.activeSeat === null) {
    return Object.freeze([]);
  }

  if (
    state.reservations.decisions.length >= 4 ||
    hasSeatDecided(state.reservations.decisions, state.activeSeat)
  ) {
    return Object.freeze([]);
  }

  const rules = state.definition.rules;
  const hand = state.hands[state.activeSeat];
  const actions: LegalActionV3[] = [
    {
      actionId: "reservation:pass",
      action: { type: "reservation_pass" },
    },
  ];

  if (isSeatEligibleForThrow(hand, rules)) {
    actions.push({
      actionId: "reservation:throw",
      action: { type: "throw" },
    });
  }

  if (isSeatEligibleForHochzeit(hand, rules)) {
    actions.push({
      actionId: "reservation:hochzeit",
      action: { type: "hochzeit" },
    });
  }

  if (isSeatEligibleForArmut(hand, rules)) {
    actions.push({
      actionId: "reservation:armut",
      action: { type: "armut" },
    });
  }

  for (let i = 0; i < rules.derived.enabledSoloFamilySet.length; i += 1) {
    const family = rules.derived.enabledSoloFamilySet[i]!;
    actions.push({
      actionId: `reservation:solo:${family}`,
      action: { type: "solo", family },
    });
  }

  return Object.freeze(actions);
}

function apply(
  state: AuthoritativeHandStateV3,
  seat: Seat,
  action: GameActionV3,
): PhaseHandlerResultV3 {
  if (state.phase !== "reservations") {
    return {
      accepted: false,
      reason: "rule_violation",
      detail: `Reservations handler cannot run in phase "${state.phase}"`,
    };
  }

  if (seat !== state.activeSeat) {
    return {
      accepted: false,
      reason: "wrong_seat",
      detail: `Expected activeSeat ${String(state.activeSeat)}, got ${seat}`,
    };
  }

  if (!isReservationAction(action)) {
    return {
      accepted: false,
      reason: "rule_violation",
      detail: `Action "${action.type}" is not a valid reservation action`,
    };
  }

  if (state.reservations.decisions.length >= 4) {
    return {
      accepted: false,
      reason: "rule_violation",
      detail: "All 4 reservation decisions have already been recorded",
    };
  }

  if (hasSeatDecided(state.reservations.decisions, seat)) {
    return {
      accepted: false,
      reason: "rule_violation",
      detail: `Seat ${seat} has already submitted a reservation decision`,
    };
  }

  const rules = state.definition.rules;
  const hand = state.hands[seat];

  switch (action.type) {
    case "reservation_pass":
      break;
    case "throw": {
      if (!isSeatEligibleForThrow(hand, rules)) {
        return {
          accepted: false,
          reason: "rule_violation",
          detail: `Seat ${seat} is not eligible to throw under the active ruleset`,
        };
      }
      break;
    }
    case "hochzeit": {
      if (!isSeatEligibleForHochzeit(hand, rules)) {
        return {
          accepted: false,
          reason: "rule_violation",
          detail: `Seat ${seat} is not eligible to declare Hochzeit`,
        };
      }
      break;
    }
    case "armut": {
      if (!isSeatEligibleForArmut(hand, rules)) {
        return {
          accepted: false,
          reason: "rule_violation",
          detail: `Seat ${seat} is not eligible to declare Armut`,
        };
      }
      break;
    }
    case "solo": {
      const enabledFamilies: readonly string[] =
        rules.derived.enabledSoloFamilySet;
      if (!enabledFamilies.includes(action.family)) {
        return {
          accepted: false,
          reason: "rule_violation",
          detail: `Solo family "${action.family}" is not enabled in the active ruleset`,
        };
      }
      break;
    }
  }

  const nextDecisions: readonly ReservationDecisionV3[] = [
    ...state.reservations.decisions,
    { seat, action },
  ];

  const publicEvents: PublicGameEvent[] = [
    action.type === "solo"
      ? { type: "reservation", seat, action: "solo", family: action.family }
      : { type: "reservation", seat, action: action.type },
  ];

  if (nextDecisions.length < 4) {
    const nextActiveSeat =
      state.reservations.order.find(
        (candidate) => !hasSeatDecided(nextDecisions, candidate),
      ) ?? null;

    return {
      accepted: true,
      nextState: {
        ...state,
        activeSeat: nextActiveSeat,
        reservations: {
          ...state.reservations,
          decisions: nextDecisions,
        },
      },
      publicEvents,
    };
  }

  const winner = resolveWinningDecision(
    nextDecisions,
    state.reservations.order,
    rules,
  );

  if (winner !== null) {
    const winnerSeat = winner.decision.seat;
    const winnerAction = winner.decision.action;

    if (winnerAction.type === "throw") {
      publicEvents.push({ type: "phase_changed", phase: "completed" });
      return {
        accepted: true,
        nextState: {
          ...state,
          phase: "completed",
          activeSeat: null,
          reservations: {
            ...state.reservations,
            decisions: nextDecisions,
            resolvedWinnerSeat: winnerSeat,
            resolvedKind: "throw",
          },
          outcome: {
            type: "redeal",
            reason: "throw",
            initiatorSeat: winnerSeat,
          },
        },
        publicEvents,
      };
    }

    if (winnerAction.type === "solo") {
      const family = winnerAction.family as SoloFamilyV3;
      const contract: ContractKindV3 = { type: "solo", family };
      const parties: PartyState = {
        type: "resolved",
        re: [winnerSeat],
        kontra: otherSeatsSorted(winnerSeat),
        soloSeat: winnerSeat,
      };
      const leaderSeat: Seat =
        rules.spec.solos.soloLeader === "soloist"
          ? winnerSeat
          : state.openingSeat;

      publicEvents.push({ type: "phase_changed", phase: "play" });
      return {
        accepted: true,
        nextState: {
          ...state,
          phase: "play",
          activeSeat: leaderSeat,
          contract,
          parties,
          reservations: {
            ...state.reservations,
            decisions: nextDecisions,
            resolvedWinnerSeat: winnerSeat,
            resolvedKind: "lustsolo",
          },
        },
        publicEvents,
      };
    }

    if (winnerAction.type === "armut") {
      const contract: ContractKindV3 = { type: "armut" };
      const parties: PartyState = {
        type: "resolved",
        re: [winnerSeat],
        kontra: otherSeatsSorted(winnerSeat),
      };
      const candidateOrder = seatOrderFrom(winnerSeat).slice(1);

      publicEvents.push({ type: "phase_changed", phase: "poverty_exchange" });
      return {
        accepted: true,
        nextState: {
          ...state,
          phase: "poverty_exchange",
          activeSeat: winnerSeat,
          contract,
          parties,
          reservations: {
            ...state.reservations,
            decisions: nextDecisions,
            resolvedWinnerSeat: winnerSeat,
            resolvedKind: "armut",
          },
          poverty: {
            armutSeat: winnerSeat,
            partnerSeat: null,
            candidateOrder,
            rejectedSeats: [],
            offeredCards: [],
            returnedCards: [],
            trumpCountOffered: 0,
            exchangeStage: "awaiting_offer",
          },
        },
        publicEvents,
      };
    }

    if (winnerAction.type === "hochzeit") {
      const contract: ContractKindV3 = { type: "hochzeit" };
      const parties: PartyState = {
        type: "contingent",
        hochzeitSeat: winnerSeat,
      };

      publicEvents.push({ type: "phase_changed", phase: "play" });
      return {
        accepted: true,
        nextState: {
          ...state,
          phase: "play",
          activeSeat: state.openingSeat,
          contract,
          parties,
          reservations: {
            ...state.reservations,
            decisions: nextDecisions,
            resolvedWinnerSeat: winnerSeat,
            resolvedKind: "hochzeit",
          },
          hochzeit: {
            hochzeitSeat: winnerSeat,
            clarified: false,
            clarificationTrickIndex: null,
            partnerSeat: null,
            silentSolo: false,
          },
        },
        publicEvents,
      };
    }
  }

  // All pass -> normal contract (or silent solo if one seat holds both Club Queens)
  const cqHolders: Seat[] = [];
  const nonCqHolders: Seat[] = [];
  let doubleCqSeat: Seat | null = null;

  for (let i = 0; i < SEATS.length; i += 1) {
    const s = SEATS[i]!;
    const seatHand = state.hands[s];
    const has0 = seatHand.includes(CLUB_QUEEN_0);
    const has1 = seatHand.includes(CLUB_QUEEN_1);
    if (has0 && has1) {
      doubleCqSeat = s;
    }
    if (has0 || has1) {
      cqHolders.push(s);
    } else {
      nonCqHolders.push(s);
    }
  }

  const contract: ContractKindV3 = { type: "normal" };
  let parties: PartyState;
  let hochzeit = state.hochzeit;

  if (doubleCqSeat !== null) {
    // A single seat holding both Club Queens is structurally a 1v3 Re hand in
    // Doppelkopf, so soloSeat is always set on parties. hochzeit.silentSolo
    // records whether silent solo rules are enabled for this ruleset.
    parties = {
      type: "resolved",
      re: [doubleCqSeat],
      kontra: otherSeatsSorted(doubleCqSeat),
      soloSeat: doubleCqSeat,
    };
    if (rules.spec.hochzeit.silentSoloEnabled) {
      hochzeit = {
        hochzeitSeat: doubleCqSeat,
        clarified: true,
        clarificationTrickIndex: null,
        partnerSeat: null,
        silentSolo: true,
      };
    }
  } else {
    parties = {
      type: "resolved",
      re: cqHolders,
      kontra: nonCqHolders,
    };
  }

  publicEvents.push({ type: "phase_changed", phase: "play" });
  return {
    accepted: true,
    nextState: {
      ...state,
      phase: "play",
      activeSeat: state.openingSeat,
      contract,
      parties,
      hochzeit,
      reservations: {
        ...state.reservations,
        decisions: nextDecisions,
        resolvedWinnerSeat: null,
        resolvedKind: "normal",
      },
    },
    publicEvents,
  };
}

export const reservationsPhaseHandler: PhaseHandlerV3 = Object.freeze({
  phase: "reservations",
  legalActions,
  apply,
});
