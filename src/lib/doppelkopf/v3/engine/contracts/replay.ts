import type { GameDefinition } from "./core";

export interface ReplayStepV3 {
  actionId: string;
  stateHashBefore: string;
  stateHashAfter: string;
  /** Optional per-step hash hook for future multiplayer commit-reveal or hash-chaining outside the hot transition loop. */
  stepHash?: string;
}

export interface AuthoritativeGameReplayV3 {
  replaySchema: "doko-replay-v3";
  engineVersion: string;
  definition: GameDefinition;
  steps: readonly ReplayStepV3[];
}
