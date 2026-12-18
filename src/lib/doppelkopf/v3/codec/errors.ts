export type CanonicalCodecErrorCode =
  | "UNDEFINED_VALUE"
  | "UNSUPPORTED_TYPE"
  | "NON_FINITE_NUMBER"
  | "CIRCULAR_REFERENCE"
  | "NON_PLAIN_OBJECT"
  | "UNKNOWN_SCHEMA"
  | "INVALID_DOMAIN";

export class CanonicalCodecError extends Error {
  readonly code: CanonicalCodecErrorCode;
  readonly path?: string;

  constructor(code: CanonicalCodecErrorCode, message: string, path?: string) {
    super(path ? `${message} (at ${path})` : message);
    this.name = "CanonicalCodecError";
    this.code = code;
    this.path = path;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
