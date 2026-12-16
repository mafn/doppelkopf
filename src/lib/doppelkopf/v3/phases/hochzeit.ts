import {
  isTrump,
  type CardMechanicsContextV3,
  type TrickStateV3,
} from "../cards";
import type { Seat } from "../engine/contracts/core";
import type { PartyState } from "../engine/contracts/state";
import type {
  AuthoritativeHandStateV3,
  HochzeitStateV3,
} from "../engine/kernel";
import { SEATS } from "../prng";
import type { HochzeitFindingRuleV3 } from "../rules";

export interface HochzeitEvaluationResultV3 {
  readonly parties: PartyState;
  readonly hochzeit: HochzeitStateV3;
  readonly redeal: boolean;
}

function trickQualifiesForHochzeit(
  completedTrick: TrickStateV3,
  hochzeitSeat: Seat,
  findingRule: HochzeitFindingRuleV3,
  ctx: CardMechanicsContextV3,
): boolean {
  if (
    completedTrick.winner === null ||
    completedTrick.winner === hochzeitSeat
  ) {
    return false;
  }

  const leadPlay = completedTrick.plays[0];
  if (leadPlay === undefined) {
    return false;
  }

  switch (findingRule) {
    case "first_foreign_trick":
      return true;
    case "first_foreign_trump_trick":
      return isTrump(leadPlay.card, ctx);
    case "first_foreign_color_trick":
      return !isTrump(leadPlay.card, ctx);
    case "first_foreign_eye_trick":
      return completedTrick.points > 0;
  }
}

/**
 * Pure evaluation of Hochzeit clarification upon trick completion.
 *
 * Does not mutate `state`. Returns updated `parties`, `hochzeit`, and whether
 * an unresolved Hochzeit triggers a `redeal`.
 */
export function evaluateHochzeitOnTrickCompleted(
  state: AuthoritativeHandStateV3,
  completedTrick: TrickStateV3,
): HochzeitEvaluationResultV3 {
  if (state.parties.type !== "contingent" || state.hochzeit.clarified) {
    return {
      parties: state.parties,
      hochzeit: state.hochzeit,
      redeal: false,
    };
  }

  const hochzeitSeat = state.parties.hochzeitSeat;
  const trickNumber = completedTrick.trickIndex + 1;
  const hochzeitSpec = state.definition.rules.spec.hochzeit;
  const maxTrick = hochzeitSpec.clarificationMaxTrick;

  const ctx: CardMechanicsContextV3 = {
    contract: state.contract ?? { type: "hochzeit" },
    trumpConfig: state.definition.rules.derived.trumpConfig,
    schweineActive: state.promotions.schweineActive,
    superschweineActive: state.promotions.superschweineActive,
    isFinalTrick:
      completedTrick.trickIndex ===
      state.definition.rules.derived.tricksPerHand - 1,
  };

  if (
    trickNumber <= maxTrick &&
    trickQualifiesForHochzeit(
      completedTrick,
      hochzeitSeat,
      hochzeitSpec.findingRule,
      ctx,
    )
  ) {
    const partnerSeat = completedTrick.winner!;
    const re: readonly Seat[] = SEATS.filter(
      (s) => s === hochzeitSeat || s === partnerSeat,
    );
    const kontra: readonly Seat[] = SEATS.filter(
      (s) => s !== hochzeitSeat && s !== partnerSeat,
    );

    return {
      parties: {
        type: "resolved",
        re,
        kontra,
      },
      hochzeit: {
        hochzeitSeat,
        clarified: true,
        clarificationTrickIndex: completedTrick.trickIndex,
        partnerSeat,
        silentSolo: false,
      },
      redeal: false,
    };
  }

  if (trickNumber >= maxTrick) {
    if (hochzeitSpec.unresolvedFallback === "redeal") {
      return {
        parties: state.parties,
        hochzeit: {
          ...state.hochzeit,
          clarified: true,
        },
        redeal: true,
      };
    }

    const re: readonly Seat[] = [hochzeitSeat];
    const kontra: readonly Seat[] = SEATS.filter((s) => s !== hochzeitSeat);

    return {
      parties: {
        type: "resolved",
        re,
        kontra,
        soloSeat: hochzeitSeat,
      },
      hochzeit: {
        hochzeitSeat,
        clarified: true,
        clarificationTrickIndex: completedTrick.trickIndex,
        partnerSeat: null,
        silentSolo: true,
      },
      redeal: false,
    };
  }

  return {
    parties: state.parties,
    hochzeit: state.hochzeit,
    redeal: false,
  };
}
