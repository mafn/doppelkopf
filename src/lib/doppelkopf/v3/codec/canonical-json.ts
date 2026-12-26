import { CanonicalCodecError } from "./errors";
import { compareCodeUnits } from "./ordering";

const utf8Encoder = new TextEncoder();

function formatPropertyPath(basePath: string, key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)
    ? `${basePath}.${key}`
    : `${basePath}[${JSON.stringify(key)}]`;
}

function ownDataValue(obj: object, key: string, path: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(obj, key);
  if (descriptor !== undefined && !("value" in descriptor)) {
    throw new CanonicalCodecError(
      "UNSUPPORTED_TYPE",
      "Cannot canonically encode an accessor property",
      path,
    );
  }
  return descriptor?.value;
}

function encodeValue(
  value: unknown,
  ancestors: Set<object>,
  path: string,
): string {
  if (value === null) {
    return "null";
  }

  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";

    case "number": {
      if (!Number.isFinite(value)) {
        throw new CanonicalCodecError(
          "NON_FINITE_NUMBER",
          `Cannot canonically encode non-finite number: ${String(value)}`,
          path,
        );
      }
      // Normalize -0 to 0 explicitly.
      return Object.is(value, -0) ? "0" : JSON.stringify(value);
    }

    case "string":
      return JSON.stringify(value);

    case "undefined":
      throw new CanonicalCodecError(
        "UNDEFINED_VALUE",
        "Cannot canonically encode undefined value",
        path,
      );

    case "function":
    case "symbol":
    case "bigint":
      throw new CanonicalCodecError(
        "UNSUPPORTED_TYPE",
        `Cannot canonically encode value of type ${typeof value}`,
        path,
      );

    case "object": {
      const obj = value as object;

      if (ancestors.has(obj)) {
        throw new CanonicalCodecError(
          "CIRCULAR_REFERENCE",
          "Cannot canonically encode circular reference",
          path,
        );
      }

      if (Array.isArray(obj)) {
        if (Object.getPrototypeOf(obj) !== Array.prototype) {
          throw new CanonicalCodecError(
            "NON_PLAIN_OBJECT",
            "Cannot canonically encode subclassed Array instance",
            path,
          );
        }

        ancestors.add(obj);
        try {
          const encodedItems: string[] = new Array(obj.length);
          for (let i = 0; i < obj.length; i += 1) {
            const itemPath = `${path}[${i}]`;
            encodedItems[i] = encodeValue(
              ownDataValue(obj, String(i), itemPath),
              ancestors,
              itemPath,
            );
          }
          return `[${encodedItems.join(",")}]`;
        } finally {
          ancestors.delete(obj);
        }
      }

      const proto: unknown = Object.getPrototypeOf(obj);
      if (proto !== Object.prototype && proto !== null) {
        const tag = Object.prototype.toString.call(obj);
        throw new CanonicalCodecError(
          "NON_PLAIN_OBJECT",
          `Cannot canonically encode non-plain object (${tag})`,
          path,
        );
      }

      const ownSymbols = Object.getOwnPropertySymbols(obj);
      for (let i = 0; i < ownSymbols.length; i += 1) {
        const sym = ownSymbols[i]!;
        if (Object.prototype.propertyIsEnumerable.call(obj, sym)) {
          throw new CanonicalCodecError(
            "UNSUPPORTED_TYPE",
            `Cannot canonically encode object with enumerable symbol key (${String(sym)})`,
            path,
          );
        }
      }

      const keys = Object.keys(obj).sort(compareCodeUnits);

      ancestors.add(obj);
      try {
        const entries: string[] = new Array(keys.length);
        for (let i = 0; i < keys.length; i += 1) {
          const key = keys[i]!;
          const propPath = formatPropertyPath(path, key);
          const encodedProp = encodeValue(
            ownDataValue(obj, key, propPath),
            ancestors,
            propPath,
          );
          entries[i] = `${JSON.stringify(key)}:${encodedProp}`;
        }
        return `{${entries.join(",")}}`;
      } finally {
        ancestors.delete(obj);
      }
    }

    default:
      throw new CanonicalCodecError(
        "UNSUPPORTED_TYPE",
        `Cannot canonically encode value of type ${typeof value}`,
        path,
      );
  }
}

/**
 * Encodes a value into deterministic, compact, locale-independent canonical JSON.
 *
 * - Object keys are sorted by UTF-16 code unit order.
 * - `-0` is normalized to `0`.
 * - Rejects `undefined`, functions, symbols, `bigint`, non-finite numbers,
 *   circular references, and non-plain objects with `CanonicalCodecError`.
 */
export function encodeCanonicalJson(value: unknown): string {
  return encodeValue(value, new Set<object>(), "$");
}

/**
 * Encodes a value into UTF-8 bytes of its canonical JSON representation.
 */
export function encodeCanonicalBytes(value: unknown): Uint8Array {
  return utf8Encoder.encode(encodeCanonicalJson(value));
}
