import {
  AUTHORIZATION_HEADER,
  CLIENT_IP_HEADER,
  JSON_CONTENT_TYPE,
  REQUEST_ID_HEADER,
  SESSION_TOKEN_HEADER,
} from './client.constants.js';
import type {
  CallOptions,
  HttpMethod,
  PiloOptions,
  QueryValue,
  RequestInput,
  Transport,
} from './client.types.js';
import { PiloConnectionError, piloErrorFrom } from './errors.js';

// A path value is percent-encoded, which protects every character except the three values a URL
// treats specially as a whole segment: an empty one, "." and "..", which URL normalization would
// silently turn into another route. They are never valid identifiers: refused before any request.
function segment(name: string, value: string | undefined): string {
  if (value === undefined || value === '' || value === '.' || value === '..') {
    throw new TypeError(`Invalid ${name}: an identifier is expected`);
  }
  return encodeURIComponent(value);
}

function pathOf(route: string, values: Record<string, string> = {}): string {
  return route.replace(/\{(\w+)\}/g, (_, name: string) => segment(name, values[name]));
}

function queryOf(query: Record<string, QueryValue> = {}): string {
  const parameters = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) parameters.set(name, String(value));
  }
  const text = parameters.toString();
  return text === '' ? '' : `?${text}`;
}

function headersOf(apiKey: string, input: RequestInput, options: CallOptions): Headers {
  const headers = new Headers({ accept: JSON_CONTENT_TYPE });
  headers.set(AUTHORIZATION_HEADER, `Bearer ${apiKey}`);
  if (input.body !== undefined) headers.set('content-type', JSON_CONTENT_TYPE);
  if (options.sessionToken !== undefined) headers.set(SESSION_TOKEN_HEADER, options.sessionToken);
  if (options.clientIp !== undefined) headers.set(CLIENT_IP_HEADER, options.clientIp);
  if (options.requestId !== undefined) headers.set(REQUEST_ID_HEADER, options.requestId);
  return headers;
}

// An answer's JSON body: `undefined` when it has none, `invalid` when it is not JSON.
async function jsonOf(response: Response): Promise<{ value: unknown; invalid: boolean }> {
  const text = await response.text();
  if (text === '') return { value: undefined, invalid: false };
  try {
    return { value: JSON.parse(text) as unknown, invalid: false };
  } catch {
    return { value: undefined, invalid: true };
  }
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
}

/**
 * The HTTP side of the client: one request, one answer. A 2xx gives its body, any other answer
 * becomes a `PiloError`, and no answer at all a `PiloConnectionError`. Errors name the route,
 * never its values: no key, token or password reaches a message.
 */
export function createTransport(options: PiloOptions): Transport {
  if (typeof options.apiKey !== 'string' || options.apiKey === '') {
    throw new TypeError('createPilo: apiKey is required');
  }
  // Validated once: a wrong base URL fails at start-up, not at the first call.
  const origin = new URL(options.baseUrl).href.replace(/\/+$/, '');
  const send = options.fetch ?? globalThis.fetch;
  if (typeof send !== 'function') {
    throw new TypeError('createPilo: this runtime has no fetch, pass one in the options');
  }

  return {
    async request<T>(
      method: HttpMethod,
      route: string,
      input: RequestInput = {},
      call: CallOptions = {},
    ): Promise<T> {
      const url = `${origin}${pathOf(route, input.path)}${queryOf(input.query)}`;
      let response: Response;
      let body: { value: unknown; invalid: boolean };
      try {
        response = await send(url, {
          method,
          headers: headersOf(options.apiKey, input, call),
          ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
          ...(call.signal === undefined ? {} : { signal: call.signal }),
        });
        body = await jsonOf(response);
      } catch (error) {
        // The caller's own abort or timeout is theirs to recognize: passed as it is.
        if (isAbort(error)) throw error;
        throw new PiloConnectionError(`${method} ${route}: no answer from Pilo`, { cause: error });
      }
      if (!response.ok) throw piloErrorFrom(response, body.value);
      if (body.invalid) {
        throw new PiloConnectionError(`${method} ${route}: the answer is not JSON`);
      }
      return body.value as T;
    },
  };
}
