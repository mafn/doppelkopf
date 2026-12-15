# Doppelkopf V3 Implementation Backlog (Slim V3)

This index defines the **Slim V3 ("ship fast, research later")** implementation plan. Tasks are split into medium-effort slices that can be assigned independently once their dependencies are complete.

## Product strategy & agents

1. **Strong Heuristic + Endgame PIMC (`V3.1`)**: An evolved TypeScript `heuristic-v3` paired with lightweight endgame PIMC (last 3–4 tricks) and a modular canonical-subset Armut selector. Ships immediately in the browser with 0 MB model download.
2. **Model-Free Distilled Policy Agent (`V3.2` → `V3.3`)**: A single compact rule-conditioned policy/value model (hand multiset + ordered public-event sequence) with implicit belief learned via auxiliary training heads. Runs as a single-pass ONNX model in a Web Worker.
   - **Armut handling**: Post-exchange Armut trick play runs inside the main bot using a private `cards_exchanged` feature plane; Armut acceptance and 3-card return stay behind a **modular specialist hook** (heuristic/rollout in `V3.1`–`V3.2`, optional tiny standalone `armut_value.onnx` in `V3.3+`).
   - **Training path**: Distill `heuristic-v3` + offline PIMC rollouts first (`V3.2`), then fine-tune with **Deep Monte Carlo (DMC)** + population cross-play on a single local GPU/Mac (`V3.3`).

## Workstreams

- [Greenfield engine](backlog/ENGINE.md): Core single-hand 48-card engine (Solos, Hochzeit, Announcements, **Armut**, optional Schweine, plus DDV Turnierregeln preset).
- [Integration, runtime, and release](backlog/INTEGRATION.md): Agent runtime, `heuristic-v3`, Classic-first unified browser controller, tactical corpus, and local manifest verification.
- [ML, distillation, and research](backlog/ML-BELIEF-SEARCH.md): TS-featurized binary shards, early heuristic/PIMC distillation (`V3.2`), DMC + population fine-tuning (`V3.3`), and deferred research extensions.

## Global dependency gates

```text
1. V3.0: Certified 48-card single-hand engine (Solos, Hochzeit, Announcements, Armut, optional Schweine + Turnierregeln preset).
  -> 2. V3.1: Strong playable browser upgrade (heuristic-v3 + endgame PIMC + modular Armut selector + unified Classic controller).
  -> 3. V3.2: First tiny deployable learned bot (single compact ONNX policy distilled from heuristic-v3 + offline PIMC traces).
  -> 4. V3.3: Strength & robustness upgrade (DMC fine-tuning + stranger-partner population cross-play).
  -> 5. V3.x (Deferred): 40-card pack, multi-hand sessions (Bock/Pflichtsolo/redeals), Oblivious/Tournament skins, Altdeutsches Blatt deck theme, optional research (armut_value.onnx, BEL-001..004, WSP surgical patching, HF registry).
```

Start parallel work from the dependency graph, not from document order. A task may not change an upstream schema incidentally; create an explicit schema-version task when a contract must change.

## Cross-workstream ownership

One task owns each shared artifact:

| Artifact                                                                                                            | Owner                                    | Consumers                             |
| ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------- |
| Transition legality, correctness fixtures, replay, legal-random traversal, worker determinism, engine benchmarks    | `ENG3-014A`, `ENG3-015A`                 | Integration and ML                    |
| Agent interface (with modular Armut selector hook), response validation, browser controller, multi-agent scheduling | `V3-AGT-001`, `V3-WEB-001`, `V3-SIM-001` | Evaluation and ML                     |
| Canonical matched-deal, tactical, cross-play, and promotion harness                                                 | `V3-EVAL-001`                            | ML evaluation tasks and release gates |
| PyTorch/ONNX export and numerical parity                                                                            | `DEPLOY-001`                             | Runtime artifact validation           |
| Browser policy Web Worker + local manifest/SHA-256 check                                                            | `DEPLOY-002`                             | `V3-WEB-001`                          |

Dependency aliases used inside workstream documents map to concrete tasks:

```text
CORE-0 = ENG3-001 (Done)
CORE-1 = ENG3-012
RULES-1 = ENG3-013A
CORE-2 = OBS-READY = ENG3-014A
BASE-1 = CORE-READY = ENG3-015A
RUNNER-READY = V3-SIM-001
EXPORTED-MODEL = DEPLOY-001
```

## Explicitly Pruned & Deferred Scope

- **Pruned from critical path:**
  - Cryptographic SHA-256 hash-chaining & `saltedPrivateCommitments` inside hot transitions (`stepHash?` remains optional for a future multiplayer server audit wrapper).
  - Dual-language Python featurizer (`ML-002`) — TS workers emit pre-featurized tensors into binary shards.
  - Mandatory parallel ablations: GRU vs. Transformer (`MODEL-002/003/005`), Recurrent PPO vs. DMC (`TRAIN-002/004`), and 4-tier search ladder / GO-MCTS (`SEARCH-001/002/004`).
  - Live browser hybrid search (`DEPLOY-003`) and Hugging Face registry automation (`V3-REL-001` — replaced by local manifest + SHA-256 verification until multiple models ship).
- **Deferred to `V3.x` (Post-`V3.2`):**
  - 40-card pack (`ENG3-013B..015B`) and multi-hand sessions (`ENG3-013C..015C`: Bock, Pflichtsolo, redeals).
  - `Oblivious` / `Tournament` visual skin migration and _Altdeutsches Blatt_ open-licensed SVG deck theme.
  - Explicit DP constrained belief sampler (`BEL-001..004`), standalone `armut_value.onnx` specialist, and Weight-Space Programming (WSP) surgical patching experiments.

The training repository consumes the canonical engine through a read-only Git submodule at `vendor/doppelkopf`, pinned to an exact commit. `engine.lock.json` must match the gitlink, schema IDs, and rule hashes before generation or evaluation runs.
