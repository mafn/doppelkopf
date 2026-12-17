import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { describe, it } from "node:test";

import { encodeCanonicalJson } from "../../../src/lib/doppelkopf/v3/codec";
import type { AgentObservationV3 } from "../../../src/lib/doppelkopf/v3/engine/contracts/observation";
import { createHand } from "../../../src/lib/doppelkopf/v3/engine/hand";
import {
  OBSERVATION_SCHEMA_V3,
  observationFor,
} from "../../../src/lib/doppelkopf/v3/engine/observation";
import {
  DEFAULT_MAX_SIMULATION_STEPS,
  SimulationError,
  createLegalRandomAgent,
  partitionSeeds,
  simulateBatch,
  simulateBatchPartitioned,
  simulateHand,
  type SimulatedStepV3,
  type SyncDecisionAgentV3,
} from "../../../src/lib/doppelkopf/v3/engine/simulation";
import { SEATS, createPrng } from "../../../src/lib/doppelkopf/v3/prng";
import {
  TURNIER_48_V1,
  WEBSITE_48_V1,
} from "../../../src/lib/doppelkopf/v3/rules/packs";

const GOLDEN_SEEDS: readonly number[] = Object.freeze(
  Array.from({ length: 24 }, (_, idx) => 1001 + idx),
);

const CONSERVATION_SEEDS: readonly number[] = Object.freeze(
  Array.from({ length: 100 }, (_, idx) => 2001 + idx),
);

// Pinned golden hashes for GOLDEN_SEEDS (1001..1024)
const PINNED_WEBSITE_48_V1_BATCH_HASH = "v3h1:14873d9dbb9398a8b36f1eff52765478";
const PINNED_TURNIER_48_V1_BATCH_HASH = "v3h1:71603f1a46d7a88ff8f5d61b57b348a6";

describe("Doppelkopf V3 deterministic simulation (ENG3-015A)", () => {
  it("matches fixed-seed batch goldens for WEBSITE_48_V1 and TURNIER_48_V1", () => {
    const websiteSummary = simulateBatch({
      rules: WEBSITE_48_V1,
      seeds: GOLDEN_SEEDS,
    });
    const turnierSummary = simulateBatch({
      rules: TURNIER_48_V1,
      seeds: GOLDEN_SEEDS,
    });

    // Re-running must be 100% deterministic
    const websiteRepeat = simulateBatch({
      rules: WEBSITE_48_V1,
      seeds: GOLDEN_SEEDS,
    });
    assert.equal(websiteRepeat.batchHash, websiteSummary.batchHash);
    assert.equal(
      encodeCanonicalJson(websiteRepeat),
      encodeCanonicalJson(websiteSummary),
    );

    assert.equal(websiteSummary.rulesetId, WEBSITE_48_V1.id);
    assert.equal(websiteSummary.rulesetHash, WEBSITE_48_V1.hash);
    assert.equal(websiteSummary.handCount, GOLDEN_SEEDS.length);
    assert.equal(
      websiteSummary.settledCount + websiteSummary.redealCount,
      GOLDEN_SEEDS.length,
    );
    assert.ok(websiteSummary.totalDecisions > 0);
    assert.equal(websiteSummary.batchHash, PINNED_WEBSITE_48_V1_BATCH_HASH);

    assert.equal(turnierSummary.rulesetId, TURNIER_48_V1.id);
    assert.equal(turnierSummary.rulesetHash, TURNIER_48_V1.hash);
    assert.equal(turnierSummary.handCount, GOLDEN_SEEDS.length);
    assert.equal(
      turnierSummary.settledCount + turnierSummary.redealCount,
      GOLDEN_SEEDS.length,
    );
    assert.ok(turnierSummary.totalDecisions > 0);
    assert.equal(turnierSummary.batchHash, PINNED_TURNIER_48_V1_BATCH_HASH);

    // Distinct rulesets must produce distinct batch hashes
    assert.notEqual(websiteSummary.batchHash, turnierSummary.batchHash);
  });

  it("produces byte-identical batch results across workerCount = 1, 8, and 32", () => {
    const unpartitioned = simulateBatch({
      rules: WEBSITE_48_V1,
      seeds: GOLDEN_SEEDS,
    });
    const w1 = simulateBatchPartitioned({
      rules: WEBSITE_48_V1,
      seeds: GOLDEN_SEEDS,
      workerCount: 1,
    });
    const w8 = simulateBatchPartitioned({
      rules: WEBSITE_48_V1,
      seeds: GOLDEN_SEEDS,
      workerCount: 8,
    });
    const w32 = simulateBatchPartitioned({
      rules: WEBSITE_48_V1,
      seeds: GOLDEN_SEEDS,
      workerCount: 32,
    });

    for (const candidate of [w1, w8, w32]) {
      assert.equal(candidate.batchHash, unpartitioned.batchHash);
      assert.deepEqual(
        candidate.cumulativeUtility,
        unpartitioned.cumulativeUtility,
      );
      assert.equal(candidate.results.length, unpartitioned.results.length);
      for (let i = 0; i < unpartitioned.results.length; i += 1) {
        assert.equal(
          candidate.results[i]!.finalStateHash,
          unpartitioned.results[i]!.finalStateHash,
        );
        assert.equal(
          candidate.results[i]!.trajectoryHash,
          unpartitioned.results[i]!.trajectoryHash,
        );
      }
      assert.equal(
        encodeCanonicalJson(candidate),
        encodeCanonicalJson(unpartitioned),
      );
    }

    // Verify partitionSeeds preserves exact seed sequence across worker counts
    for (const workerCount of [1, 3, 8, 32]) {
      const parts = partitionSeeds(GOLDEN_SEEDS, workerCount);
      assert.equal(parts.length, workerCount);
      const flattened = parts.flat();
      assert.deepEqual(flattened, GOLDEN_SEEDS);
    }

    // Empty seeds list and duplicate seeds must match unpartitioned simulateBatch
    const emptyUnpart = simulateBatch({ rules: WEBSITE_48_V1, seeds: [] });
    const emptyPart = simulateBatchPartitioned({
      rules: WEBSITE_48_V1,
      seeds: [],
      workerCount: 4,
    });
    assert.equal(emptyPart.handCount, 0);
    assert.equal(emptyPart.batchHash, emptyUnpart.batchHash);
    assert.deepEqual(emptyPart.cumulativeUtility, { 0: 0, 1: 0, 2: 0, 3: 0 });

    const dupSeeds = [1001, 1001, 1002, 1001];
    const dupUnpart = simulateBatch({ rules: WEBSITE_48_V1, seeds: dupSeeds });
    const dupPart = simulateBatchPartitioned({
      rules: WEBSITE_48_V1,
      seeds: dupSeeds,
      workerCount: 3,
    });
    assert.equal(dupPart.handCount, 4);
    assert.equal(dupPart.batchHash, dupUnpart.batchHash);
    assert.equal(
      dupPart.results[0]!.finalStateHash,
      dupPart.results[1]!.finalStateHash,
    );
    assert.equal(
      dupPart.results[0]!.finalStateHash,
      dupPart.results[3]!.finalStateHash,
    );
  });

  it("enforces strict observation-only isolation for SyncDecisionAgentV3", () => {
    const seenObservations: AgentObservationV3[] = [];
    const inspectingAgent: SyncDecisionAgentV3 = {
      id: "inspecting-agent",
      selectActionId(observation, legalActions, rng) {
        assert.equal(observation.schema, OBSERVATION_SCHEMA_V3);
        assert.equal(observation.actor, 0);
        assert.equal(Object.isFrozen(observation), true);
        assert.equal("hands" in observation, false);
        assert.equal("parties" in observation, false);
        seenObservations.push(observation);
        return legalActions[rng.nextInt(legalActions.length)]!.actionId;
      },
    };

    const result = simulateHand({
      rules: WEBSITE_48_V1,
      seed: 1001,
      dealer: 0,
      agent: inspectingAgent,
    });
    assert.equal(seenObservations.length, result.decisions);
    assert.ok(seenObservations.length > 0);
  });

  it("captures contiguous state-hash trajectories without altering trajectoryHash", () => {
    const withoutTrajectory = simulateHand({
      rules: WEBSITE_48_V1,
      seed: 1001,
      dealer: 0,
      captureTrajectory: false,
    });
    const withTrajectory = simulateHand({
      rules: WEBSITE_48_V1,
      seed: 1001,
      dealer: 0,
      captureTrajectory: true,
    });

    assert.equal(withoutTrajectory.trajectory, undefined);
    const trajectory = withTrajectory.trajectory;
    if (trajectory === undefined) {
      throw new Error("Expected trajectory to be captured");
    }
    assert.equal(trajectory.length, withTrajectory.decisions);
    assert.equal(
      withTrajectory.trajectoryHash,
      withoutTrajectory.trajectoryHash,
    );
    assert.equal(
      withTrajectory.finalStateHash,
      withoutTrajectory.finalStateHash,
    );
    assert.deepEqual(withTrajectory.utility, withoutTrajectory.utility);

    for (let i = 0; i < trajectory.length; i += 1) {
      const entry: SimulatedStepV3 = trajectory[i]!;
      assert.equal(entry.step, i);
      if (i > 0) {
        assert.equal(entry.stateHashBefore, trajectory[i - 1]!.stateHashAfter);
      }
    }
    const lastStep = trajectory[trajectory.length - 1]!;
    assert.equal(lastStep.stateHashAfter, withTrajectory.finalStateHash);
  });

  it("propagates hard failures as SimulationError on invalid actions, empty legal sets, and maxSteps overflow", () => {
    const invalidActionAgent: SyncDecisionAgentV3 = {
      id: "invalid-action-agent",
      selectActionId: () => "nonexistent:action:id",
    };

    assert.throws(
      () =>
        simulateHand({
          rules: WEBSITE_48_V1,
          seed: 1001,
          dealer: 0,
          agent: invalidActionAgent,
        }),
      (err: unknown) =>
        err instanceof SimulationError && err.code === "action_rejected",
    );

    const emptyActionAgent: SyncDecisionAgentV3 = {
      id: "empty-action-agent",
      selectActionId: () => "",
    };

    assert.throws(
      () =>
        simulateHand({
          rules: WEBSITE_48_V1,
          seed: 1001,
          dealer: 0,
          agent: emptyActionAgent,
        }),
      (err: unknown) =>
        err instanceof SimulationError && err.code === "invalid_action_id",
    );

    assert.throws(
      () =>
        simulateHand({
          rules: WEBSITE_48_V1,
          seed: 1001,
          dealer: 0,
          maxSteps: 3,
        }),
      (err: unknown) =>
        err instanceof SimulationError && err.code === "max_steps_exceeded",
    );

    assert.throws(
      () =>
        simulateHand({
          rules: WEBSITE_48_V1,
          seed: 1001,
          dealer: 0,
          maxSteps: -1,
        }),
      (err: unknown) =>
        err instanceof SimulationError && err.code === "invalid_max_steps",
    );

    const legalRandom = createLegalRandomAgent("test-random");
    const initial = createHand({
      rules: WEBSITE_48_V1,
      seed: 1001,
      dealer: 0,
    });
    const initialObs = observationFor(initial.state, initial.state.activeSeat!);
    const rng = createPrng(1001, "policy");
    assert.throws(
      () => legalRandom.selectActionId(initialObs, [], rng),
      (err: unknown) =>
        err instanceof SimulationError && err.code === "empty_legal_actions",
    );

    assert.throws(
      () => partitionSeeds(GOLDEN_SEEDS, 0),
      (err: unknown) =>
        err instanceof SimulationError && err.code === "invalid_worker_count",
    );
    assert.throws(
      () =>
        simulateBatchPartitioned({
          rules: WEBSITE_48_V1,
          seeds: GOLDEN_SEEDS,
          workerCount: -4,
        }),
      (err: unknown) =>
        err instanceof SimulationError && err.code === "invalid_worker_count",
    );
    assert.equal(DEFAULT_MAX_SIMULATION_STEPS, 256);
  });

  it("conserves zero-sum utility across a 100-hand batch", () => {
    const summary = simulateBatch({
      rules: WEBSITE_48_V1,
      seeds: CONSERVATION_SEEDS,
    });

    assert.equal(summary.handCount, 100);
    assert.equal(summary.settledCount + summary.redealCount, 100);
    assert.ok(summary.settledCount > 0);

    let cumulativeSum = 0;
    for (const seat of SEATS) {
      cumulativeSum += summary.cumulativeUtility[seat];
    }
    assert.equal(cumulativeSum, 0);

    for (const result of summary.results) {
      if (result.outcomeType === "redeal") {
        assert.equal(result.utility, null);
      } else {
        assert.notEqual(result.utility, null);
        const handSum =
          result.utility![0] +
          result.utility![1] +
          result.utility![2] +
          result.utility![3];
        assert.equal(handSum, 0);
      }
    }
  });

  it("passes CI-sized benchmark smoke test on WEBSITE_48_V1 with valid throughput and metadata", () => {
    const warmupSeeds = Array.from({ length: 5 }, (_, idx) => 9001 + idx);
    const benchSeeds = Array.from({ length: 40 }, (_, idx) => 10001 + idx);

    // Warm-up pass
    simulateBatch({ rules: WEBSITE_48_V1, seeds: warmupSeeds });

    const startMs = performance.now();
    const summary = simulateBatch({ rules: WEBSITE_48_V1, seeds: benchSeeds });
    const elapsedMs = Math.max(performance.now() - startMs, 0.001);
    const elapsedSec = elapsedMs / 1000;

    const handsPerSec = summary.handCount / elapsedSec;
    const decisionsPerSec = summary.totalDecisions / elapsedSec;

    assert.equal(summary.rulesetId, WEBSITE_48_V1.id);
    assert.equal(summary.rulesetHash, WEBSITE_48_V1.hash);
    assert.equal(summary.handCount, benchSeeds.length);
    assert.ok(summary.totalDecisions > 0);
    assert.ok(Number.isFinite(handsPerSec) && handsPerSec > 0);
    assert.ok(Number.isFinite(decisionsPerSec) && decisionsPerSec > 0);
  });

  it("keeps simulation.ts 100% browser-safe (no node: imports, no Math.random)", () => {
    const source = readFileSync(
      new URL(
        "../../../src/lib/doppelkopf/v3/engine/simulation.ts",
        import.meta.url,
      ),
      "utf8",
    );
    assert.equal(/["']node:/.test(source), false);
    assert.equal(/\bMath\.random\b/.test(source), false);
  });
});
