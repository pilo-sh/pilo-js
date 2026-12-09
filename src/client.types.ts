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
  /** A correlation id of yours, sent in `x-request-id` and returned by Pilo in its errors. */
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

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type QueryValue = string | number | boolean | undefined;

export interface RequestInput {
  /** Values of the route's `{placeholders}`. */
  path?: Record<string, string>;
  query?: Record<string, QueryValue>;
  body?: unknown;
}

/** Sends one request of the runtime API: what the generated resources are built on. */
export interface Transport {
  request<T>(
    method: HttpMethod,
    route: string,
    input?: RequestInput,
    options?: CallOptions,
  ): Promise<T>;
}

/** The fields of Pilo's error envelope, read from an answer. */
export interface PiloErrorFields {
  status: number;
  code: string;
  message: string;
  requestId: string | undefined;
  details: Readonly<Record<string, unknown>> | undefined;
  retryAfter: number | undefined;
}

/** The client `createPilo` returns: the runtime API's resources. */
export type Pilo = ReturnType<typeof createResources>;
