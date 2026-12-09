import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createPilo, isPiloError, PiloConnectionError, PiloError } from './index.js';
import type { Organization } from './index.js';

const API_KEY = 'sk_test_never_in_an_error';
const SESSION_TOKEN = 'session-token-never-in-an-error';

function answer(status: number, body?: unknown, headers: Record<string, string> = {}): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

// A client whose fetch is a mock answering `response`, and the requests it received.
function clientAnswering(response: Response | Error) {
  const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    if (response instanceof Error) throw response;
    return response;
  });
  const pilo = createPilo({ baseUrl: 'https://api.example.com/', apiKey: API_KEY, fetch });
  const sent = () => {
    const [url, init] = fetch.mock.calls[0] ?? [];
    return {
      url: String(url),
      method: init?.method,
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
      signal: init?.signal,
    };
  };
  return { pilo, fetch, sent };
}

async function refusal(call: Promise<unknown>): Promise<unknown> {
  try {
    await call;
  } catch (error) {
    return error;
  }
  throw new Error('the call was expected to fail');
}

describe('createPilo', () => {
  it('refuses a missing key or a base URL that is not one', () => {
    expect(() => createPilo({ baseUrl: 'https://api.example.com', apiKey: '' })).toThrow(TypeError);
    expect(() => createPilo({ baseUrl: 'api.example.com', apiKey: API_KEY })).toThrow(TypeError);
  });

  it('authenticates with the API key and sends the JSON body', async () => {
    const { pilo, sent } = clientAnswering(
      answer(202, { email: 'ada@example.com', retryAfter: 60 }),
    );

    const result = await pilo.auth.signUp(
      { email: 'ada@example.com', password: 'a long password', firstName: 'Ada', locale: 'en' },
      { clientIp: '203.0.113.7' },
    );

    expect(result).toEqual({ email: 'ada@example.com', retryAfter: 60 });
    expectTypeOf(result.retryAfter).toBeNumber();
    const request = sent();
    expect(request.method).toBe('POST');
    expect(request.url).toBe('https://api.example.com/v1/auth/sign-up');
    expect(request.headers.get('authorization')).toBe(`Bearer ${API_KEY}`);
    expect(request.headers.get('content-type')).toBe('application/json');
    expect(request.headers.get('x-client-ip')).toBe('203.0.113.7');
    expect(request.headers.has('x-session-token')).toBe(false);
    expect(request.body).toEqual({
      email: 'ada@example.com',
      password: 'a long password',
      firstName: 'Ada',
      locale: 'en',
    });
  });

  it('acts for a signed-in person with their session token, and passes the request id', async () => {
    const { pilo, sent } = clientAnswering(answer(200, { items: [] }));
    const controller = new AbortController();

    const { items } = await pilo.organizations.list({
      sessionToken: SESSION_TOKEN,
      requestId: 'req_mine',
      signal: controller.signal,
    });

    expectTypeOf(items).toEqualTypeOf<Organization[]>();
    const request = sent();
    expect(request.method).toBe('GET');
    expect(request.headers.get('x-session-token')).toBe(SESSION_TOKEN);
    expect(request.headers.get('x-request-id')).toBe('req_mine');
    expect(request.headers.has('content-type')).toBe(false);
    expect(request.body).toBeUndefined();
    expect(request.signal).toBe(controller.signal);
  });

  it('requires by type what the contract requires', () => {
    const { pilo } = clientAnswering(answer(200, {}));
    const typed = () => {
      // @ts-expect-error a call acting for a person needs their session token
      void pilo.organizations.list();
      // @ts-expect-error a visitor's call needs their address
      void pilo.auth.signIn({ email: 'ada@example.com', password: 'x' }, {});
      // @ts-expect-error the body is the contract's
      void pilo.auth.signIn({ email: 'ada@example.com' }, { clientIp: '203.0.113.7' });
    };
    expect(typed).toBeTypeOf('function');
  });

  it('puts identifiers in the path, encoded, and the query after it', async () => {
    const { pilo, sent } = clientAnswering(answer(200, {}));
    await pilo.organizations.changeMemberRole(
      'org_1',
      'mem/2 ?',
      { roleId: 'rol_builtin_admin' },
      { sessionToken: SESSION_TOKEN },
    );
    expect(sent().url).toBe('https://api.example.com/v1/organizations/org_1/members/mem%2F2%20%3F');
    expect(sent().method).toBe('PATCH');

    const usage = clientAnswering(answer(200, {}));
    await usage.pilo.usage.getUsage(
      'org_1',
      { from: '2026-01-01T00:00:00Z', to: '2026-02-01T00:00:00Z' },
      { sessionToken: SESSION_TOKEN },
    );
    expect(usage.sent().url).toBe(
      'https://api.example.com/v1/organizations/org_1/usage?from=2026-01-01T00%3A00%3A00Z&to=2026-02-01T00%3A00%3A00Z',
    );

    const catalog = clientAnswering(answer(200, { items: [] }));
    await catalog.pilo.catalog.listProducts();
    expect(catalog.sent().url).toBe('https://api.example.com/v1/catalog/products');
  });

  it('refuses an identifier that would change the route, before any request', async () => {
    const { pilo, fetch } = clientAnswering(answer(200, {}));
    for (const id of ['', '.', '..']) {
      // oxlint-disable-next-line no-await-in-loop
      const error = await refusal(pilo.organizations.get(id, { sessionToken: SESSION_TOKEN }));
      expect(error).toBeInstanceOf(TypeError);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('answers nothing for a 204', async () => {
    const { pilo, sent } = clientAnswering(answer(204));
    await expect(pilo.auth.signOut({ sessionToken: SESSION_TOKEN })).resolves.toBeUndefined();
    expect(sent().url).toBe('https://api.example.com/v1/auth/sign-out');
  });
});

describe('errors', () => {
  it("turns Pilo's error envelope into a PiloError", async () => {
    const { pilo } = clientAnswering(
      answer(401, {
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password',
        requestId: 'req_01jabc',
        details: { remainingAttempts: 3 },
      }),
    );

    const error = await refusal(
      pilo.auth.signIn(
        { email: 'ada@example.com', password: 'wrong' },
        { clientIp: '203.0.113.7' },
      ),
    );

    expect(error).toBeInstanceOf(PiloError);
    expect(isPiloError(error, 'INVALID_CREDENTIALS')).toBe(true);
    expect(isPiloError(error, 'RATE_LIMITED')).toBe(false);
    expect(error).toMatchObject({
      name: 'PiloError',
      status: 401,
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid email or password',
      requestId: 'req_01jabc',
      details: { remainingAttempts: 3 },
      retryAfter: undefined,
    });
  });

  it('gives the seconds to wait on a 429, from the header or the details', async () => {
    const limited = { code: 'RATE_LIMITED', message: 'Too many requests, retry later' };
    const header = clientAnswering(
      answer(
        429,
        { ...limited, requestId: 'req_1', details: { retryAfter: 99 } },
        {
          'retry-after': '42',
        },
      ),
    );
    expect(
      await refusal(header.pilo.auth.resendSignUpCode({ email: 'ada@example.com' })),
    ).toMatchObject({ status: 429, code: 'RATE_LIMITED', retryAfter: 42 });

    const details = clientAnswering(
      answer(429, { ...limited, requestId: 'req_1', details: { retryAfter: 17 } }),
    );
    expect(
      await refusal(details.pilo.auth.resendSignUpCode({ email: 'ada@example.com' })),
    ).toMatchObject({ retryAfter: 17 });
  });

  it('reads a Retry-After given as a date', async () => {
    vi.useFakeTimers({ now: new Date('2026-01-15T12:00:00Z') });
    try {
      const { pilo } = clientAnswering(
        answer(503, undefined, { 'retry-after': 'Thu, 15 Jan 2026 12:00:30 GMT' }),
      );
      expect(await refusal(pilo.catalog.listProducts())).toMatchObject({ retryAfter: 30 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps an answer that is not the envelope an error, with the request id of its header', async () => {
    const { pilo } = clientAnswering(
      new Response('<html>Bad gateway</html>', {
        status: 502,
        headers: { 'x-request-id': 'req_from_header' },
      }),
    );
    expect(await refusal(pilo.catalog.listProducts())).toMatchObject({
      name: 'PiloError',
      status: 502,
      code: 'UNKNOWN_ERROR',
      message: 'Pilo answered 502',
      requestId: 'req_from_header',
      details: undefined,
    });
  });

  it('tells a request without an answer apart, and names no secret', async () => {
    const cause = new TypeError(`fetch failed for Bearer ${API_KEY}`);
    const { pilo } = clientAnswering(cause);

    const error = await refusal(pilo.account.get({ sessionToken: SESSION_TOKEN }));

    expect(error).toBeInstanceOf(PiloConnectionError);
    expect(error).not.toBeInstanceOf(PiloError);
    expect((error as Error).message).toBe('GET /v1/me: no answer from Pilo');
    expect((error as Error).cause).toBe(cause);
  });

  it('never writes the key, the session token or a password in an error', async () => {
    const password = 'a-password-never-in-an-error';
    const body = { email: 'ada@example.com', password };
    const failures = [
      answer(401, {
        code: 'UNAUTHENTICATED',
        message: 'Missing or invalid credentials',
        requestId: 'req_1',
      }),
      new Response('not json', { status: 200 }),
      new TypeError('fetch failed'),
    ];
    for (const failure of failures) {
      const { pilo } = clientAnswering(failure);
      // oxlint-disable-next-line no-await-in-loop
      const error = (await refusal(
        pilo.auth.signIn(body, { clientIp: '203.0.113.7', sessionToken: SESSION_TOKEN }),
      )) as Error;
      const text = `${error.name} ${error.message} ${error.stack} ${JSON.stringify(error)}`;
      expect(text).not.toContain(API_KEY);
      expect(text).not.toContain(SESSION_TOKEN);
      expect(text).not.toContain(password);
    }
  });

  it("leaves the caller's abort as it is", async () => {
    const abort = new DOMException('The operation was aborted', 'AbortError');
    const { pilo } = clientAnswering(abort);
    expect(await refusal(pilo.catalog.listProducts())).toBe(abort);
  });
});
