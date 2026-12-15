import {
  cardTypeOf,
  parsePhysicalCardId,
  type CardTypeId,
  type PhysicalCardId,
} from "../prng/deck";
import { classifyCard, validateCardMechanicsContext } from "./trump";
import type {
  CardCategoryV3,
  CardInput,
  CardMechanicsContextV3,
} from "./types";

function categoriesMatch(a: CardCategoryV3, b: CardCategoryV3): boolean {
  if (a.isTrump && b.isTrump) {
    return true;
  }
  if (!a.isTrump && !b.isTrump) {
    return a.suit === b.suit;
  }
  return false;
}

export function followCategory(
  leadCard: CardInput,
  ctx: CardMechanicsContextV3,
): CardCategoryV3 {
  return classifyCard(leadCard, ctx);
}

export function legalCardsForTrick(
  hand: readonly PhysicalCardId[],
  leadCard: CardInput | null,
  ctx: CardMechanicsContextV3,
): readonly PhysicalCardId[] {
  validateCardMechanicsContext(ctx);
  for (const card of hand) {
    parsePhysicalCardId(card);
  }

  if (leadCard === null) {
    return [...hand];
  }

  const required = followCategory(leadCard, ctx);
  const matching: PhysicalCardId[] = [];
  for (const card of hand) {
    if (categoriesMatch(classifyCard(card, ctx), required)) {
      matching.push(card);
    }
  }

  return matching.length > 0 ? matching : [...hand];
}

export function legalCardTypesForTrick(
  hand: readonly PhysicalCardId[],
  leadCard: CardInput | null,
  ctx: CardMechanicsContextV3,
): readonly CardTypeId[] {
  const legal = legalCardsForTrick(hand, leadCard, ctx);
  const seen = new Set<CardTypeId>();
  const uniqueTypes: CardTypeId[] = [];
  for (const card of legal) {
    const cardType = cardTypeOf(card);
    if (!seen.has(cardType)) {
      seen.add(cardType);
      uniqueTypes.push(cardType);
    }
  }
  return uniqueTypes;
}

export function isLegalPlay(
  card: PhysicalCardId,
  hand: readonly PhysicalCardId[],
  leadCard: CardInput | null,
  ctx: CardMechanicsContextV3,
): boolean {
  parsePhysicalCardId(card);
  const legal = legalCardsForTrick(hand, leadCard, ctx);
  return legal.includes(card);
}
