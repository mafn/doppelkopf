import { encodeCanonicalBytes } from "./canonical-json";
import { CanonicalCodecError } from "./errors";

/**
 * Version prefix for synchronous 128-bit V3 canonical fingerprints.
 *
 * Format: `v3h1:<32 lowercase hex chars>` (MurmurHash3_x86_128 body/finalizer with
 * four distinct fixed 32-bit lane seeds so even empty and short inputs have four
 * independent lanes).
 *
 * NOTE: `v3h1:` is a fast, non-cryptographic fingerprint intended for ruleset,
 * state, and replay identity (`stateHashBefore` / `stateHashAfter`). It MUST NOT
 * be used for adversarial commit-reveal or cryptographic hash chains (`stepHash`).
 */
export const CANONICAL_HASH_PREFIX = "v3h1:";

const SEED_1 = 0x56334831; // "V3H1"
const SEED_2 = 0x9e3779b9;
const SEED_3 = 0x85ebca6b;
const SEED_4 = 0xc2b2ae35;

const C1 = 0x239b961b;
const C2 = 0xab0e9789;
const C3 = 0x38b34ae5;
const C4 = 0xa1e38b93;

const utf8Encoder = new TextEncoder();

function rotl32(x: number, r: number): number {
  return (x << r) | (x >>> (32 - r));
}

function fmix32(h: number): number {
  let x = h;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return x >>> 0;
}

function toHex32(value: number): string {
  return (value >>> 0).toString(16).padStart(8, "0");
}

/**
 * Fast, synchronous, pure-JS 128-bit digest (MurmurHash3_x86_128) over raw UTF-8 bytes.
 * Identical across Node and all browsers without async WebCrypto overhead.
 *
 * Output format: `v3h1:<32 lowercase hex chars>`.
 */
export function hashUtf8Bytes(bytes: Uint8Array): string {
  const len = bytes.length;
  const nblocks = len >>> 4;

  let h1 = SEED_1;
  let h2 = SEED_2;
  let h3 = SEED_3;
  let h4 = SEED_4;

  for (let i = 0; i < nblocks; i += 1) {
    const offset = i << 4;

    let k1 =
      bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24) |
      0;
    let k2 =
      bytes[offset + 4]! |
      (bytes[offset + 5]! << 8) |
      (bytes[offset + 6]! << 16) |
      (bytes[offset + 7]! << 24) |
      0;
    let k3 =
      bytes[offset + 8]! |
      (bytes[offset + 9]! << 8) |
      (bytes[offset + 10]! << 16) |
      (bytes[offset + 11]! << 24) |
      0;
    let k4 =
      bytes[offset + 12]! |
      (bytes[offset + 13]! << 8) |
      (bytes[offset + 14]! << 16) |
      (bytes[offset + 15]! << 24) |
      0;

    k1 = Math.imul(k1, C1);
    k1 = rotl32(k1, 15);
    k1 = Math.imul(k1, C2);
    h1 ^= k1;
    h1 = rotl32(h1, 19);
    h1 = (h1 + h2) | 0;
    h1 = (Math.imul(h1, 5) + 0x561ccd1b) | 0;

    k2 = Math.imul(k2, C2);
    k2 = rotl32(k2, 16);
    k2 = Math.imul(k2, C3);
    h2 ^= k2;
    h2 = rotl32(h2, 17);
    h2 = (h2 + h3) | 0;
    h2 = (Math.imul(h2, 5) + 0x0bcaa747) | 0;

    k3 = Math.imul(k3, C3);
    k3 = rotl32(k3, 17);
    k3 = Math.imul(k3, C4);
    h3 ^= k3;
    h3 = rotl32(h3, 15);
    h3 = (h3 + h4) | 0;
    h3 = (Math.imul(h3, 5) + 0x96cd1c35) | 0;

    k4 = Math.imul(k4, C4);
    k4 = rotl32(k4, 18);
    k4 = Math.imul(k4, C1);
    h4 ^= k4;
    h4 = rotl32(h4, 13);
    h4 = (h4 + h1) | 0;
    h4 = (Math.imul(h4, 5) + 0x32ac3b17) | 0;
  }

  const tail = nblocks << 4;
  let k1 = 0;
  let k2 = 0;
  let k3 = 0;
  let k4 = 0;

  switch (len & 15) {
    case 15:
      k4 ^= bytes[tail + 14]! << 16;
    // fallthrough
    case 14:
      k4 ^= bytes[tail + 13]! << 8;
    // fallthrough
    case 13:
      k4 ^= bytes[tail + 12]!;
      k4 = Math.imul(k4, C4);
      k4 = rotl32(k4, 18);
      k4 = Math.imul(k4, C1);
      h4 ^= k4;
    // fallthrough
    case 12:
      k3 ^= bytes[tail + 11]! << 24;
    // fallthrough
    case 11:
      k3 ^= bytes[tail + 10]! << 16;
    // fallthrough
    case 10:
      k3 ^= bytes[tail + 9]! << 8;
    // fallthrough
    case 9:
      k3 ^= bytes[tail + 8]!;
      k3 = Math.imul(k3, C3);
      k3 = rotl32(k3, 17);
      k3 = Math.imul(k3, C4);
      h3 ^= k3;
    // fallthrough
    case 8:
      k2 ^= bytes[tail + 7]! << 24;
    // fallthrough
    case 7:
      k2 ^= bytes[tail + 6]! << 16;
    // fallthrough
    case 6:
      k2 ^= bytes[tail + 5]! << 8;
    // fallthrough
    case 5:
      k2 ^= bytes[tail + 4]!;
      k2 = Math.imul(k2, C2);
      k2 = rotl32(k2, 16);
      k2 = Math.imul(k2, C3);
      h2 ^= k2;
    // fallthrough
    case 4:
      k1 ^= bytes[tail + 3]! << 24;
    // fallthrough
    case 3:
      k1 ^= bytes[tail + 2]! << 16;
    // fallthrough
    case 2:
      k1 ^= bytes[tail + 1]! << 8;
    // fallthrough
    case 1:
      k1 ^= bytes[tail]!;
      k1 = Math.imul(k1, C1);
      k1 = rotl32(k1, 15);
      k1 = Math.imul(k1, C2);
      h1 ^= k1;
  }

  h1 ^= len;
  h2 ^= len;
  h3 ^= len;
  h4 ^= len;

  h1 = (h1 + h2) | 0;
  h1 = (h1 + h3) | 0;
  h1 = (h1 + h4) | 0;
  h2 = (h2 + h1) | 0;
  h3 = (h3 + h1) | 0;
  h4 = (h4 + h1) | 0;

  h1 = fmix32(h1);
  h2 = fmix32(h2);
  h3 = fmix32(h3);
  h4 = fmix32(h4);

  h1 = (h1 + h2) | 0;
  h1 = (h1 + h3) | 0;
  h1 = (h1 + h4) | 0;
  h2 = (h2 + h1) | 0;
  h3 = (h3 + h1) | 0;
  h4 = (h4 + h1) | 0;

  return `${CANONICAL_HASH_PREFIX}${toHex32(h1)}${toHex32(h2)}${toHex32(h3)}${toHex32(h4)}`;
}

/**
 * Canonically serializes `value` to UTF-8 bytes and returns its synchronous 128-bit digest.
 */
export function hashCanonical(value: unknown): string {
  return hashUtf8Bytes(encodeCanonicalBytes(value));
}

/**
 * Computes a domain-separated synchronous 128-bit digest of `value`.
 *
 * Uses length-prefixed domain framing starting with a NUL byte (`0x00`), which can
 * never collide with raw canonical JSON bytes or with any other `(domain, value)` pair.
 */
export function hashCanonicalWithDomain(
  domain: string,
  value: unknown,
): string {
  if (typeof domain !== "string" || domain.length === 0) {
    throw new CanonicalCodecError(
      "INVALID_DOMAIN",
      "Hash domain must be a non-empty string",
    );
  }

  const domainBytes = utf8Encoder.encode(domain);
  const headerBytes = utf8Encoder.encode(`\x00${domainBytes.length}:`);
  const payloadBytes = encodeCanonicalBytes(value);

  const framed = new Uint8Array(
    headerBytes.length + domainBytes.length + 1 + payloadBytes.length,
  );
  framed.set(headerBytes, 0);
  framed.set(domainBytes, headerBytes.length);
  framed[headerBytes.length + domainBytes.length] = 0;
  framed.set(payloadBytes, headerBytes.length + domainBytes.length + 1);

  return hashUtf8Bytes(framed);
}
