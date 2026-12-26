import type { Seat } from "../engine/contracts/core";
import { parsePhysicalCardId } from "../prng/deck";
import { toCardTypeId, trickPoints } from "./points";
import {
  classifyCard,
  nonTrumpSuitRank,
  trumpRank,
  validateCardMechanicsContext,
} from "./trump";
import type {
  CardInput,
  CardMechanicsContextV3,
  TrickEvaluationV3,
  TrickPlayV3,
  TrickStateV3,
} from "./types";

function assertValidSeat(seat: Seat): void {
  if (seat !== 0 && seat !== 1 && seat !== 2 && seat !== 3) {
    throw new RangeError(`Invalid seat: ${String(seat)}`);
  }
}

export function compareTrickCards(
  a: CardInput,
  b: CardInput,
  leadCard: CardInput,
  ctx: CardMechanicsContextV3,
): -1 | 0 | 1 {
  validateCardMechanicsContext(ctx);
  const aType = toCardTypeId(a);
  const bType = toCardTypeId(b);
  const leadType = toCardTypeId(leadCard);

  const aCat = classifyCard(aType, ctx);
  const bCat = classifyCard(bType, ctx);

  if (aCat.isTrump && !bCat.isTrump) {
    return 1;
  }
  if (!aCat.isTrump && bCat.isTrump) {
    return -1;
  }

  if (aCat.isTrump && bCat.isTrump) {
    const aRank = trumpRank(aType, ctx)!;
    const bRank = trumpRank(bType, ctx)!;
    if (aRank > bRank) {
      return 1;
    }
    if (aRank < bRank) {
      return -1;
    }
    return 0;
  }

  const leadCat = classifyCard(leadType, ctx);
  const aFollows =
    !leadCat.isTrump && !aCat.isTrump && aCat.suit === leadCat.suit;
  const bFollows =
    !leadCat.isTrump && !bCat.isTrump && bCat.suit === leadCat.suit;

  if (aFollows && !bFollows) {
    return 1;
  }
  if (!aFollows && bFollows) {
    return -1;
  }
  if (!aFollows && !bFollows) {
    return 0;
  }

  const aRank = nonTrumpSuitRank(aType, ctx)!;
  const bRank = nonTrumpSuitRank(bType, ctx)!;
  if (aRank > bRank) {
    return 1;
  }
  if (aRank < bRank) {
    return -1;
  }
  return 0;
}

export function doesCardBeat(
  challenger: CardInput,
  currentBest: CardInput,
  leadCard: CardInput,
  ctx: CardMechanicsContextV3,
): boolean {
  validateCardMechanicsContext(ctx);
  const challengerType = toCardTypeId(challenger);
  const bestType = toCardTypeId(currentBest);
  const leadType = toCardTypeId(leadCard);

  const cmp = compareTrickCards(challengerType, bestType, leadType, ctx);
  if (cmp > 0) {
    return true;
  }
  if (cmp < 0) {
    return false;
  }

  // Equal trick strength: first played wins, except Dulle-vs-Dulle when HT is trump.
  if (
    challengerType === "HT" &&
    bestType === "HT" &&
    classifyCard(challengerType, ctx).isTrump
  ) {
    switch (ctx.trumpConfig.dulleTieMode) {
      case "first_wins":
        return false;
      case "second_wins":
        return true;
      case "second_wins_except_last_trick":
        return !ctx.isFinalTrick;
    }
  }

  return false;
}

export function evaluateTrickWinner(
  plays: readonly TrickPlayV3[],
  ctx: CardMechanicsContextV3,
): TrickEvaluationV3 {
  validateCardMechanicsContext(ctx);
  if (plays.length < 1 || plays.length > 4) {
    throw new RangeError(
      `Trick must have between 1 and 4 plays (received ${plays.length})`,
    );
  }

  for (const play of plays) {
    assertValidSeat(play.seat);
    parsePhysicalCardId(play.card);
  }

  const leadCard = plays[0]!.card;
  let winningIndex = 0;
  for (let i = 1; i < plays.length; i++) {
    if (
      doesCardBeat(plays[i]!.card, plays[winningIndex]!.card, leadCard, ctx)
    ) {
      winningIndex = i;
    }
  }

  const winningPlay = plays[winningIndex]!;
  const points = trickPoints(plays.map((p) => p.card));

  return {
    winner: winningPlay.seat,
    winningIndex,
    winningCard: winningPlay.card,
    points,
  };
}

export function createTrickState(
  trickIndex: number,
  leader: Seat,
  plays: readonly TrickPlayV3[],
  ctx: CardMechanicsContextV3,
): TrickStateV3 {
  validateCardMechanicsContext(ctx);
  if (!Number.isInteger(trickIndex) || trickIndex < 0) {
    throw new RangeError(
      `trickIndex must be a non-negative integer (received ${String(trickIndex)})`,
    );
  }
  assertValidSeat(leader);

  if (plays.length === 0) {
    return Object.freeze({
      trickIndex,
      leader,
      plays: Object.freeze([]),
      winner: null,
      points: 0,
    });
  }

  if (plays.length > 4) {
    throw new RangeError(
      `Trick cannot have more than 4 plays (received ${plays.length})`,
    );
  }

  if (plays[0]!.seat !== leader) {
    throw new RangeError(
      `First play seat (${plays[0]!.seat}) must match trick leader (${leader})`,
    );
  }

  const evaluation = evaluateTrickWinner(plays, ctx);
  const frozenPlays = Object.freeze(
    plays.map((p) => Object.freeze({ seat: p.seat, card: p.card })),
  );

  return Object.freeze({
    trickIndex,
    leader,
    plays: frozenPlays,
    winner: plays.length === 4 ? evaluation.winner : null,
    points: evaluation.points,
  });
}
