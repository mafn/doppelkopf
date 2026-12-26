export const PRNG_ALGORITHM_V3 = "sfc32-v1" as const;

export const PRNG_STREAMS = [
  "deal",
  "policy",
  "world_sampling",
  "rollout",
] as const;

export type PrngStream = (typeof PRNG_STREAMS)[number];

export interface PrngDescriptorV3 {
  readonly algorithm: typeof PRNG_ALGORITHM_V3;
  readonly seed: number;
  readonly stream: PrngStream;
  readonly state: readonly [number, number, number, number];
}

export interface PortablePrng {
  readonly algorithm: typeof PRNG_ALGORITHM_V3;
  readonly seed: number;
  readonly stream: PrngStream;
  nextUint32(): number;
  nextFloat(): number;
  nextInt(maxExclusive: number): number;
  shuffle<T>(items: readonly T[]): T[];
  snapshot(): PrngDescriptorV3;
  fork(stream: PrngStream): PortablePrng;
}

const UINT32_MAX = 0xffffffff;
const UINT32_RANGE = 0x100000000;
const SFC32_WARMUP_ROUNDS = 12;

const STREAM_DOMAIN_CONSTANTS: Readonly<Record<PrngStream, number>> = {
  deal: 0x9e3779b9,
  policy: 0x85ebca6b,
  world_sampling: 0xc2b2ae35,
  rollout: 0x27d4eb2f,
};

export function isPrngStream(value: unknown): value is PrngStream {
  return (
    value === "deal" ||
    value === "policy" ||
    value === "world_sampling" ||
    value === "rollout"
  );
}

function isUint32(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= UINT32_MAX
  );
}

function formatUnknown(value: unknown): string {
  if (typeof value === "object" && value !== null) {
    return Object.prototype.toString.call(value);
  }
  return String(value);
}

function assertValidSeed(seed: number): number {
  if (!Number.isInteger(seed) || seed < -0x80000000 || seed > UINT32_MAX) {
    throw new RangeError(
      `PRNG seed must be a 32-bit integer, received: ${formatUnknown(seed)}`,
    );
  }
  return seed >>> 0;
}

function assertValidStream(stream: unknown): asserts stream is PrngStream {
  if (!isPrngStream(stream)) {
    throw new RangeError(`Invalid PRNG stream: ${formatUnknown(stream)}`);
  }
}

function splitMix32Next(state: number): { value: number; nextState: number } {
  const nextState = (state + 0x9e3779b9) >>> 0;
  let z = nextState;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  const value = (z ^ (z >>> 16)) >>> 0;
  return { value, nextState };
}

class Sfc32Prng implements PortablePrng {
  readonly algorithm = PRNG_ALGORITHM_V3;
  readonly seed: number;
  readonly stream: PrngStream;

  private a: number;
  private b: number;
  private c: number;
  private d: number;

  constructor(
    seed: number,
    stream: PrngStream,
    state: readonly [number, number, number, number],
  ) {
    this.seed = seed >>> 0;
    this.stream = stream;
    this.a = state[0] >>> 0;
    this.b = state[1] >>> 0;
    this.c = state[2] >>> 0;
    this.d = state[3] >>> 0;
  }

  nextUint32(): number {
    const t = (this.a + this.b + this.d) >>> 0;
    this.d = (this.d + 1) >>> 0;
    this.a = (this.b ^ (this.b >>> 9)) >>> 0;
    this.b = (this.c + (this.c << 3)) >>> 0;
    this.c = ((((this.c << 21) | (this.c >>> 11)) >>> 0) + t) >>> 0;
    return t;
  }

  nextFloat(): number {
    return this.nextUint32() / UINT32_RANGE;
  }

  nextInt(maxExclusive: number): number {
    if (
      !Number.isInteger(maxExclusive) ||
      maxExclusive < 1 ||
      maxExclusive > UINT32_RANGE
    ) {
      throw new RangeError(
        `nextInt maxExclusive must be an integer in [1, 2^32], received: ${String(maxExclusive)}`,
      );
    }

    if (maxExclusive === 1) {
      return 0;
    }

    if (maxExclusive === UINT32_RANGE) {
      return this.nextUint32();
    }

    // Rejection sampling to eliminate modulo bias:
    // Accept only samples >= threshold where (2^32 - threshold) is an exact multiple of maxExclusive.
    const threshold = (UINT32_RANGE - maxExclusive) % maxExclusive;
    while (true) {
      const sample = this.nextUint32();
      if (sample >= threshold) {
        return sample % maxExclusive;
      }
    }
  }

  shuffle<T>(items: readonly T[]): T[] {
    const result = items.slice();
    for (let i = result.length - 1; i > 0; i -= 1) {
      const j = this.nextInt(i + 1);
      const tmp = result[i]!;
      result[i] = result[j]!;
      result[j] = tmp;
    }
    return result;
  }

  snapshot(): PrngDescriptorV3 {
    return Object.freeze({
      algorithm: this.algorithm,
      seed: this.seed,
      stream: this.stream,
      state: Object.freeze([this.a, this.b, this.c, this.d] as const),
    });
  }

  fork(stream: PrngStream): PortablePrng {
    assertValidStream(stream);
    const childSeed = this.nextUint32();
    return createPrng(childSeed, stream);
  }
}

export function createPrng(seed: number, stream: PrngStream): PortablePrng {
  const normalizedSeed = assertValidSeed(seed);
  assertValidStream(stream);

  const domain = STREAM_DOMAIN_CONSTANTS[stream];
  let smState =
    ((normalizedSeed ^ domain) + Math.imul(domain, 0x9e3779b1)) >>> 0;

  const s0 = splitMix32Next(smState);
  smState = s0.nextState;
  const s1 = splitMix32Next(smState);
  smState = s1.nextState;
  const s2 = splitMix32Next(smState);
  smState = s2.nextState;
  const s3 = splitMix32Next(smState);

  const prng = new Sfc32Prng(normalizedSeed, stream, [
    s0.value,
    s1.value,
    s2.value,
    s3.value,
  ]);

  for (let i = 0; i < SFC32_WARMUP_ROUNDS; i += 1) {
    prng.nextUint32();
  }

  return prng;
}

export function restorePrng(descriptor: PrngDescriptorV3): PortablePrng {
  if (descriptor === null || typeof descriptor !== "object") {
    throw new TypeError("PRNG descriptor must be an object");
  }

  if (descriptor.algorithm !== PRNG_ALGORITHM_V3) {
    throw new RangeError(
      `Unsupported PRNG algorithm: ${formatUnknown(descriptor.algorithm)}`,
    );
  }

  if (!isUint32(descriptor.seed)) {
    throw new RangeError(
      `PRNG descriptor seed must be a uint32, received: ${formatUnknown(descriptor.seed)}`,
    );
  }

  assertValidStream(descriptor.stream);

  if (!Array.isArray(descriptor.state) || descriptor.state.length !== 4) {
    throw new RangeError(
      "PRNG descriptor state must be a 4-element uint32 tuple",
    );
  }

  const [a, b, c, d] = descriptor.state;
  if (!isUint32(a) || !isUint32(b) || !isUint32(c) || !isUint32(d)) {
    throw new RangeError(
      "PRNG descriptor state elements must all be uint32 integers",
    );
  }

  return new Sfc32Prng(descriptor.seed, descriptor.stream, [a, b, c, d]);
}
