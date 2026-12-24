import {
  AUTHORIZATION_HEADER,
  CLIENT_IP_HEADER,
  CLIENT_USER_AGENT_HEADER,
  CREATED_STATUS,
  IDEMPOTENCY_KEY_HEADER,
  JSON_CONTENT_TYPE,
  REQUEST_ID_HEADER,
  SESSION_TOKEN_HEADER,
} from './client.constants.js';
import type {
  HttpMethod,
  PiloOptions,
  PiloPromise,
  PiloResponse,
  QueryValue,
  RequestInput,
  RequestOptions,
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

function headersOf(apiKey: string, input: RequestInput, options: RequestOptions): Headers {
  const headers = new Headers({ accept: JSON_CONTENT_TYPE });
  headers.set(AUTHORIZATION_HEADER, `Bearer ${apiKey}`);
  if (input.body !== undefined) headers.set('content-type', JSON_CONTENT_TYPE);
  if (input.file !== undefined) headers.set('content-type', input.file.contentType);
  if (options.sessionToken !== undefined) headers.set(SESSION_TOKEN_HEADER, options.sessionToken);
  if (options.clientIp !== undefined) headers.set(CLIENT_IP_HEADER, options.clientIp);
  if (options.clientUserAgent !== undefined) {
    headers.set(CLIENT_USER_AGENT_HEADER, options.clientUserAgent);
  }
  if (options.requestId !== undefined) headers.set(REQUEST_ID_HEADER, options.requestId);
  if (options.idempotencyKey !== undefined) {
    headers.set(IDEMPOTENCY_KEY_HEADER, options.idempotencyKey);
  }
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

  async function answer<T, R extends PiloResponse<T>>(
    method: HttpMethod,
    route: string,
    input: RequestInput,
    call: RequestOptions,
  ): Promise<R> {
    // A list's page travels in the query, whatever else the query holds.
    const query = { ...input.query, limit: call.limit, cursor: call.cursor };
    const url = `${origin}${pathOf(route, input.path)}${queryOf(query)}`;
    let response: Response;
    let body: { value: unknown; invalid: boolean };
    try {
      response = await send(url, {
        method,
        headers: headersOf(options.apiKey, input, call),
        ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
        ...(input.file === undefined ? {} : { body: input.file.bytes }),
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
    const answered: PiloResponse<T> & { created: boolean } = {
      data: body.value as T,
      status: response.status,
      requestId: response.headers.get(REQUEST_ID_HEADER) ?? undefined,
      created: response.status === CREATED_STATUS,
    };
    return answered as unknown as R;
  }

  return {
    request<T, R extends PiloResponse<T> = PiloResponse<T>>(
      method: HttpMethod,
      route: string,
      input: RequestInput = {},
      call: RequestOptions = {},
    ): PiloPromise<T, R> {
      const response = answer<T, R>(method, route, input, call);
      // One request, two readings: the body alone, or the body with what came around it.
      return Object.assign(
        response.then((answered) => answered.data),
        { withResponse: () => response },
      );
    },
  };
}
