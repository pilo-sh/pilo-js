import {
  MS_PER_SECOND,
  REQUEST_ID_HEADER,
  RETRY_AFTER_HEADER,
  UNKNOWN_ERROR_CODE,
} from './client.constants.js';
import type { PiloErrorFields } from './client.types.js';
import type { PiloErrorCode } from './generated/models.types.js';

/**
 * A refusal or a failure answered by Pilo. Decide on `status` and `code`, which are stable;
 * `message` is text for a person and may change.
 */
export class PiloError extends Error {
  override readonly name = 'PiloError';
  /** HTTP status of the answer. */
  readonly status: number;
  /**
   * Stable, machine-readable code (`INVALID_CREDENTIALS`, `RATE_LIMITED`…): one of the codes
   * the contract declares (`PiloErrorCode`), or any string a newer Pilo answers.
   */
  readonly code: PiloErrorCode | (string & {});
  /** Correlation id of the request: quote it when asking about a failure. */
  readonly requestId: string | undefined;
  /** Machine-readable context (`fields`, `remainingAttempts`…), when Pilo gives one. */
  readonly details: Readonly<Record<string, unknown>> | undefined;
  /** Seconds to wait before trying again, when Pilo says so (`429`). */
  readonly retryAfter: number | undefined;

  constructor(fields: PiloErrorFields) {
    super(fields.message);
    this.status = fields.status;
    this.code = fields.code;
    this.requestId = fields.requestId;
    this.details = fields.details;
    this.retryAfter = fields.retryAfter;
  }
}

/**
 * The request never got an answer from Pilo (DNS, connection, TLS, a body that is not what was
 * announced). Nothing says whether Pilo received it: retry only what is safe to repeat.
 */
export class PiloConnectionError extends Error {
  override readonly name = 'PiloConnectionError';
}

/** A webhook that must not be trusted: `reason` says which check failed. */
export class PiloWebhookVerificationError extends Error {
  override readonly name = 'PiloWebhookVerificationError';

  constructor(
    readonly reason: 'headers' | 'secret' | 'timestamp' | 'signature' | 'body',
    message: string,
  ) {
    super(message);
  }
}

/**
 * True for an answer of Pilo, and for that `code` only when one is given: the error's `code` is
 * then narrowed to it. `ErrorCodeOf<'auth.signIn'>` lists the codes one operation declares.
 */
export function isPiloError<Code extends PiloErrorCode>(
  error: unknown,
  code: Code,
): error is PiloError & { readonly code: Code };
export function isPiloError(error: unknown, code?: string): error is PiloError;
export function isPiloError(error: unknown, code?: string): error is PiloError {
  return error instanceof PiloError && (code === undefined || error.code === code);
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

// `Retry-After` is a number of seconds, or an HTTP date.
function retryAfterSeconds(header: string | null, now: number): number | undefined {
  if (header === null || header.trim() === '') return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, Math.ceil((date - now) / MS_PER_SECOND));
}

/** Builds the error from whatever Pilo, or something in front of it, answered. */
export function piloErrorFrom(response: Response, body: unknown): PiloError {
  const fields = record(body) ?? {};
  const details = record(fields['details']);
  const detailed = details?.['retryAfter'];
  return new PiloError({
    status: response.status,
    code: typeof fields['code'] === 'string' ? fields['code'] : UNKNOWN_ERROR_CODE,
    message:
      typeof fields['message'] === 'string'
        ? fields['message']
        : `Pilo answered ${response.status}`,
    requestId:
      typeof fields['requestId'] === 'string'
        ? fields['requestId']
        : (response.headers.get(REQUEST_ID_HEADER) ?? undefined),
    details,
    retryAfter:
      retryAfterSeconds(response.headers.get(RETRY_AFTER_HEADER), Date.now()) ??
      (typeof detailed === 'number' ? detailed : undefined),
  });
}
