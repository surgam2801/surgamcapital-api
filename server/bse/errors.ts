// Every failure from the BSE layer is a BseError with a kind, so the caller can tell
// "BSE said no" from "we do not know what happened". The second kind must never be retried
// blindly: an order may exist at BSE even though the reply never reached us.
export type BseErrorKind =
  | "NOT_CONFIGURED" // credentials or address missing
  | "AUTH" // login refused, or we are holding back to avoid locking the user out
  | "UNAVAILABLE" // BSE answered with a server error: nothing was done
  | "INVALID_REQUEST" // BSE answered 4xx or a SOAP fault: our request was wrong
  | "UNKNOWN_OUTCOME" // timeout or broken connection after sending: it may have been processed
  | "BAD_RESPONSE"; // a reply we could not read

export class BseError extends Error {
  constructor(
    readonly kind: BseErrorKind,
    message: string,
    readonly detail: { status?: number; correlationId?: string } = {},
  ) {
    super(message);
    this.name = "BseError";
  }

  /** True when the same request may be sent again without risk of doing it twice. */
  get safeToRetry(): boolean {
    return this.kind === "UNAVAILABLE" || this.kind === "NOT_CONFIGURED" || this.kind === "AUTH";
  }
}
