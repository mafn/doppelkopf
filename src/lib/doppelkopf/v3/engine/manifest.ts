import { hashCanonicalWithDomain } from "../codec";
import type { DeckSize } from "../prng/deck";
import {
  COMPILED_RULESET_SCHEMA,
  deepFreeze,
  type CompiledRulesetDerivedV3,
  type CompiledRulesetSchemaV3,
  type CompiledRulesetV3,
} from "../rules";
import {
  TURNIER_48_V1,
  TURNIER_48_V1_ID,
  WEBSITE_48_V1,
  WEBSITE_48_V1_ID,
  type PrimaryPackIdV3,
} from "../rules/packs";
import type {
  ActionSchemaV3,
  EngineSchemaV3,
  ObservationSchemaV3,
  ReplaySchemaV3,
} from "./contracts/core";

export const ENGINE_MANIFEST_SCHEMA_V3 = "doko-engine-manifest-v3" as const;
export type EngineManifestSchemaV3 = typeof ENGINE_MANIFEST_SCHEMA_V3;

export const ENGINE_VERSION_V3 = "3.0.0" as const;

export type EngineManifestSchemasV3 = {
  readonly engine: EngineSchemaV3;
  readonly replay: ReplaySchemaV3;
  readonly observation: ObservationSchemaV3;
  readonly action: ActionSchemaV3;
  readonly ruleset: CompiledRulesetSchemaV3;
};

export type EnginePackManifestEntryV3 = {
  readonly id: PrimaryPackIdV3;
  readonly deckSize: DeckSize;
  readonly hash: string;
  readonly mechanicsHash: string;
  readonly derived: CompiledRulesetDerivedV3;
};

export type EngineManifestV3 = {
  readonly manifestSchema: EngineManifestSchemaV3;
  readonly engineVersion: typeof ENGINE_VERSION_V3;
  readonly schemas: EngineManifestSchemasV3;
  readonly packs: Readonly<Record<PrimaryPackIdV3, EnginePackManifestEntryV3>>;
  readonly manifestHash: string;
};

function toPackManifestEntry(
  id: PrimaryPackIdV3,
  compiled: CompiledRulesetV3,
): EnginePackManifestEntryV3 {
  return {
    id,
    deckSize: compiled.spec.deckSize,
    hash: compiled.hash,
    mechanicsHash: compiled.mechanicsHash,
    derived: compiled.derived,
  };
}

const manifestPayload = {
  manifestSchema: ENGINE_MANIFEST_SCHEMA_V3,
  engineVersion: ENGINE_VERSION_V3,
  schemas: {
    engine: "doko-engine-v3" as EngineSchemaV3,
    replay: "doko-replay-v3" as ReplaySchemaV3,
    observation: "doko-observation-v3" as ObservationSchemaV3,
    action: "doko-action-v3" as ActionSchemaV3,
    ruleset: COMPILED_RULESET_SCHEMA,
  },
  packs: {
    [WEBSITE_48_V1_ID]: toPackManifestEntry(WEBSITE_48_V1_ID, WEBSITE_48_V1),
    [TURNIER_48_V1_ID]: toPackManifestEntry(TURNIER_48_V1_ID, TURNIER_48_V1),
  },
} as const;

const manifestHash = hashCanonicalWithDomain(
  ENGINE_MANIFEST_SCHEMA_V3,
  manifestPayload,
);

export const ENGINE_MANIFEST_V3: EngineManifestV3 = deepFreeze({
  ...manifestPayload,
  manifestHash,
});
