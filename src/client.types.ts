import type { PiloErrorCode } from './generated/models.types.js';
import type { createResources } from './generated/resources.js';

/** How to reach a Pilo instance. */
export interface PiloOptions {
  /** The instance's API origin, for example `https://api.example.com`. */
  baseUrl: string;
  /**
   * A runtime API key (`sk_…`), created in the console with the scopes the application needs.
   * It is a secret: this SDK is meant for a backend, never for code shipped to a browser.
   */
  apiKey: string;
  /** Replaces the global `fetch` (tests, instrumentation, a runtime without a global one). */
  fetch?: typeof fetch;
}

/** What may accompany one call. */
export interface CallOptions {
  /** The signed-in person's session token, sent in `x-session-token`: the call acts for them. */
  sessionToken?: string;
  /** The visitor's IP address, sent in `x-client-ip`: Pilo rate-limits on it. */
  clientIp?: string;
  /**
   * The visitor's user agent, sent in `x-client-user-agent` on the calls that open a session: the
   * person sees it as the session's browser and system (`account.listSessions`).
   */
  clientUserAgent?: string;
  /**
   * A correlation id of yours, sent in `x-request-id`: Pilo answers it in `x-request-id`, on
   * success (`.withResponse()`) as in its errors.
   */
  requestId?: string;
  /** Aborts the call. */
  signal?: AbortSignal;
}

/** Options of a call that acts for a signed-in person. */
export interface SessionCallOptions extends CallOptions {
  sessionToken: string;
}

/** Options of a call that acts for a visitor: the API refuses it without their address. */
export interface VisitorCallOptions extends CallOptions {
  clientIp: string;
}

/** Options of a call that needs both the person's session and their address. */
export interface SessionVisitorCallOptions extends CallOptions {
  sessionToken: string;
  clientIp: string;
}

/** Options of a list: one page of it (docs/API.md → Pagination). */
export interface PageOptions {
  /** Items per page, from 1 to 100. Pilo answers 100 by default. */
  limit?: number;
  /** `pageInfo.nextCursor` of the previous page; absent for the first page. */
  cursor?: string;
}

/** Options of a create that may be retried. */
export interface IdempotencyOptions {
  /**
   * The idempotency key of the request, sent in `Idempotency-Key`: the same as the field of the
   * body that carries it, which may then be left out.
   */
  idempotencyKey?: string;
}

/** An answer of Pilo with what its headers and status say. */
export interface PiloResponse<T> {
  /** The answer's body: what the call resolves to without `.withResponse()`. */
  data: T;
  /** HTTP status of the answer. */
  status: number;
  /** Correlation id of the request (`x-request-id`): yours when you sent one. */
  requestId: string | undefined;
}

/** The answer of a create that may be replayed. */
export interface PiloCreateResponse<T> extends PiloResponse<T> {
  /** True when this call created it (201), false when it answers a previous call (200). */
  created: boolean;
}

/**
 * What a call returns: a promise of the answer's body, and `.withResponse()` for the body with
 * the status and the request id.
 */
export type PiloPromise<T, R extends PiloResponse<T> = PiloResponse<T>> = Promise<T> & {
  withResponse(): Promise<R>;
};

/** One page of a list. */
export interface PiloPage<T> {
  items: T[];
  pageInfo: { nextCursor: string | null };
}

/** Everything a call may send besides its input: what the transport reads. */
export type RequestOptions = CallOptions & PageOptions & IdempotencyOptions;

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type QueryValue = string | number | boolean | undefined;

export interface RequestInput {
  /** Values of the route's `{placeholders}`. */
  path?: Record<string, string>;
  query?: Record<string, QueryValue>;
  body?: unknown;
  /** A file sent as the body, as it is, instead of JSON. */
  file?: PiloFile;
}

/** A file an operation sends as it is, such as an organization's logo. */
export interface PiloFile {
  /** Its media type, e.g. `image/png`. */
  contentType: string;
  bytes: Uint8Array;
}

/** Sends one request of the runtime API: what the generated resources are built on. */
export interface Transport {
  request<T, R extends PiloResponse<T> = PiloResponse<T>>(
    method: HttpMethod,
    route: string,
    input?: RequestInput,
    options?: RequestOptions,
  ): PiloPromise<T, R>;
}

/** The fields of Pilo's error envelope, read from an answer. */
export interface PiloErrorFields {
  status: number;
  code: PiloErrorCode | (string & {});
  message: string;
  requestId: string | undefined;
  details: Readonly<Record<string, unknown>> | undefined;
  retryAfter: number | undefined;
}

/** The client `createPilo` returns: the runtime API's resources. */
export type Pilo = ReturnType<typeof createResources>;
