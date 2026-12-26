import { expect, test } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { build } from "vite";

import {
  ENGINE_MANIFEST_V3,
  TURNIER_48_V1,
  WEBSITE_48_V1,
  applyActionById,
  buildReplayStep,
  createHand,
  createPrng,
  dealHands,
  executeReplay,
  hashCanonical,
  hashHandState,
  hashObservation,
  legalActionsFor,
  observationFor,
  recordHandReplay,
  simulateBatch,
} from "../src/lib/doppelkopf/v3";

const v3EntryPath = fileURLToPath(
  new URL("../src/lib/doppelkopf/v3/index.ts", import.meta.url),
);

async function buildV3BrowserIife(): Promise<string> {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      lib: {
        entry: v3EntryPath,
        formats: ["iife"],
        name: "DokoV3",
        fileName: "doko-v3-parity",
      },
    },
  });

  const outputs = Array.isArray(result) ? result : [result];
  for (const output of outputs) {
    if ("output" in output) {
      for (const chunk of output.output) {
        if (chunk.type === "chunk") {
          return chunk.code;
        }
      }
    }
  }
  throw new Error("Failed to emit IIFE chunk for V3 browser parity test");
}

test("V3 engine produces byte-identical hashes, deals, observations, replays, and simulations in Chromium vs Node", async ({
  page,
}) => {
  const bundleCode = await buildV3BrowserIife();
  await page.setContent("<!doctype html><html><body></body></html>");
  await page.addScriptTag({ content: bundleCode });

  const seeds = [101, 102, 103, 104, 105, 106];

  // Node reference values
  const nodeManifestHash = ENGINE_MANIFEST_V3.manifestHash;
  const nodeDeal = dealHands({ seed: 42, dealer: 1, deckSize: 48 });
  const nodeDealHash = hashCanonical(nodeDeal);
  const nodeWebsiteBatch = simulateBatch({ rules: WEBSITE_48_V1, seeds });
  const nodeTurnierBatch = simulateBatch({ rules: TURNIER_48_V1, seeds });

  // Node recorded hand replay + observation hash
  const initial = createHand({
    rules: WEBSITE_48_V1,
    seed: 77,
    dealer: 0,
  }).state;
  const initialObsHash = hashObservation(observationFor(initial, 1));
  let cur = initial;
  const prng = createPrng(77, "policy");
  const steps = [];
  while (cur.phase !== "completed") {
    const legal = legalActionsFor(cur);
    const chosen = legal[prng.nextInt(legal.length)]!;
    const res = applyActionById(cur, cur.activeSeat!, chosen.actionId);
    expect(res.accepted).toBe(true);
    if (!res.accepted) break;
    steps.push(buildReplayStep(cur, chosen.actionId, res.state));
    cur = res.state;
  }
  const nodeReplay = recordHandReplay(initial, steps);
  const nodeReplayExecuted = executeReplay(nodeReplay, {
    expectedRuleset: WEBSITE_48_V1,
  });
  const nodeFinalStateHash = hashHandState(cur);
  expect(nodeReplayExecuted.finalStateHash).toBe(nodeFinalStateHash);

  // Execute the exact same operations inside real Chromium
  const browserResult = await page.evaluate(
    ({ evalSeeds, replayPayload }) => {
      const v3 = (globalThis as unknown as { DokoV3: Record<string, any> })
        .DokoV3;
      const deal = v3.dealHands({ seed: 42, dealer: 1, deckSize: 48 });
      const websiteBatch = v3.simulateBatch({
        rules: v3.WEBSITE_48_V1,
        seeds: evalSeeds,
      });
      const turnierBatch = v3.simulateBatch({
        rules: v3.TURNIER_48_V1,
        seeds: evalSeeds,
      });
      const initHand = v3.createHand({
        rules: v3.WEBSITE_48_V1,
        seed: 77,
        dealer: 0,
      }).state;
      const obsHash = v3.hashObservation(v3.observationFor(initHand, 1));
      const replayed = v3.executeReplay(replayPayload, {
        expectedRuleset: v3.WEBSITE_48_V1,
      });

      return {
        manifestHash: v3.ENGINE_MANIFEST_V3.manifestHash,
        dealHash: v3.hashCanonical(deal),
        websiteBatchHash: websiteBatch.batchHash,
        websiteUtility: websiteBatch.cumulativeUtility,
        turnierBatchHash: turnierBatch.batchHash,
        turnierUtility: turnierBatch.cumulativeUtility,
        initialObsHash: obsHash,
        replayFinalStateHash: replayed.finalStateHash,
        replayHash: replayed.replayHash,
      };
    },
    { evalSeeds: seeds, replayPayload: nodeReplay },
  );

  expect(browserResult.manifestHash).toBe(nodeManifestHash);
  expect(browserResult.dealHash).toBe(nodeDealHash);
  expect(browserResult.websiteBatchHash).toBe(nodeWebsiteBatch.batchHash);
  expect(browserResult.websiteUtility).toEqual(
    nodeWebsiteBatch.cumulativeUtility,
  );
  expect(browserResult.turnierBatchHash).toBe(nodeTurnierBatch.batchHash);
  expect(browserResult.turnierUtility).toEqual(
    nodeTurnierBatch.cumulativeUtility,
  );
  expect(browserResult.initialObsHash).toBe(initialObsHash);
  expect(browserResult.replayFinalStateHash).toBe(nodeFinalStateHash);
  expect(browserResult.replayHash).toBe(nodeReplayExecuted.replayHash);
});
