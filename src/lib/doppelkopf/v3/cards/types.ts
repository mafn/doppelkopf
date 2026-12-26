import type { Seat } from "../engine/contracts/core";
import type { CardTypeId, PhysicalCardId, Suit } from "../prng/deck";
import type { CompiledTrumpConfigV3, SoloFamilyV3 } from "../rules/types";

export type ContractKindV3 =
  | { readonly type: "normal" }
  | { readonly type: "hochzeit" }
  | { readonly type: "armut" }
  | { readonly type: "solo"; readonly family: SoloFamilyV3 };

export interface CardMechanicsContextV3 {
  readonly contract: ContractKindV3;
  readonly trumpConfig: CompiledTrumpConfigV3;
  readonly schweineActive: boolean;
  readonly superschweineActive: boolean;
  readonly isFinalTrick: boolean;
}

export type CardCategoryV3 =
  | { readonly isTrump: true }
  | { readonly isTrump: false; readonly suit: Suit };

export interface TrickPlayV3 {
  readonly seat: Seat;
  readonly card: PhysicalCardId;
}

export interface TrickStateV3 {
  readonly trickIndex: number;
  readonly leader: Seat;
  readonly plays: readonly TrickPlayV3[];
  readonly winner: Seat | null;
  readonly points: number;
}

export interface TrickEvaluationV3 {
  readonly winner: Seat;
  readonly winningIndex: number;
  readonly winningCard: PhysicalCardId;
  readonly points: number;
}

export type CardInput = CardTypeId | PhysicalCardId;
