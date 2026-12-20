import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createPilo, isPiloError, paginate, PiloConnectionError, PiloError } from './index.js';
import type { ErrorCodeOf, Member, Organization, PiloErrorCode } from './index.js';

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

  it('sends a file as it is, with its own type', async () => {
    const { pilo, fetch } = clientAnswering(answer(200, { id: 'org_1' }));
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

    await pilo.organizations.uploadLogo(
      'org_1',
      { contentType: 'image/png', bytes },
      { sessionToken: SESSION_TOKEN },
    );

    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(String(url)).toBe('https://api.example.com/v1/organizations/org_1/logo');
    expect(init?.method).toBe('PUT');
    expect(new Headers(init?.headers).get('content-type')).toBe('image/png');
    expect(init?.body).toBe(bytes);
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
      await refusal(
        header.pilo.auth.resendSignUpCode(
          { email: 'ada@example.com' },
          { clientIp: '203.0.113.7' },
        ),
      ),
    ).toMatchObject({ status: 429, code: 'RATE_LIMITED', retryAfter: 42 });

    const details = clientAnswering(
      answer(429, { ...limited, requestId: 'req_1', details: { retryAfter: 17 } }),
    );
    expect(
      await refusal(
        details.pilo.auth.resendSignUpCode(
          { email: 'ada@example.com' },
          { clientIp: '203.0.113.7' },
        ),
      ),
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

const member = (id: string) => ({ id }) as Member;

// What the contract declares since #395, as the SDK exposes it.
describe('the contract in the client', () => {
  it('sends the page of a list in the query, from the options', async () => {
    const { pilo, sent } = clientAnswering(
      answer(200, { items: [member('mem_1')], pageInfo: { nextCursor: 'next' } }),
    );
    const page = await pilo.organizations.listMembers('org_1', {
      sessionToken: SESSION_TOKEN,
      limit: 1,
      cursor: 'abc',
    });
    expect(sent().url).toBe(
      'https://api.example.com/v1/organizations/org_1/members?limit=1&cursor=abc',
    );
    expect(page.pageInfo.nextCursor).toBe('next');
    expectTypeOf(page.pageInfo.nextCursor).toEqualTypeOf<string | null>();
    expectTypeOf(page.items).toEqualTypeOf<Member[]>();

    // A list with a query of its own keeps it: the page comes beside it.
    const catalog = clientAnswering(answer(200, { items: [], pageInfo: { nextCursor: null } }));
    await catalog.pilo.catalog.listProducts({ locale: 'fr' }, { limit: 10 });
    expect(catalog.sent().url).toBe(
      'https://api.example.com/v1/catalog/products?locale=fr&limit=10',
    );
    // Without a page, nothing is added.
    const plain = clientAnswering(answer(200, { items: [], pageInfo: { nextCursor: null } }));
    await plain.pilo.organizations.list({ sessionToken: SESSION_TOKEN });
    expect(plain.sent().url).toBe('https://api.example.com/v1/organizations');
  });

  it('iterates every page of a list with paginate', async () => {
    const pages: Record<string, unknown> = {
      first: { items: [member('mem_1'), member('mem_2')], pageInfo: { nextCursor: 'c2' } },
      c2: { items: [member('mem_3')], pageInfo: { nextCursor: 'c3' } },
      c3: { items: [], pageInfo: { nextCursor: null } },
    };
    const fetch = vi.fn(async (url: string | URL | Request) =>
      answer(200, pages[new URL(String(url)).searchParams.get('cursor') ?? 'first']),
    );
    const pilo = createPilo({ baseUrl: 'https://api.example.com', apiKey: API_KEY, fetch });
    const seen: string[] = [];
    for await (const item of paginate((page) =>
      pilo.organizations.listMembers('org_1', { sessionToken: SESSION_TOKEN, limit: 2, ...page }),
    )) {
      expectTypeOf(item).toEqualTypeOf<Member>();
      seen.push(item.id);
    }
    expect(seen).toEqual(['mem_1', 'mem_2', 'mem_3']);
    expect(fetch.mock.calls.map(([url]) => new URL(String(url)).search)).toEqual([
      '?limit=2',
      '?limit=2&cursor=c2',
      '?limit=2&cursor=c3',
    ]);
    // Stopping early stops asking.
    fetch.mockClear();
    for await (const item of paginate((page) =>
      pilo.organizations.listMembers('org_1', { sessionToken: SESSION_TOKEN, ...page }),
    )) {
      expect(item.id).toBe('mem_1');
      break;
    }
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('gives the request id and the status of a success with withResponse', async () => {
    const { pilo, fetch } = clientAnswering(
      answer(200, { items: [], pageInfo: { nextCursor: null } }, { 'x-request-id': 'req_42' }),
    );
    const call = pilo.organizations.list({ sessionToken: SESSION_TOKEN, requestId: 'req_42' });
    const response = await call.withResponse();
    expect(response).toMatchObject({ status: 200, requestId: 'req_42' });
    expect(response.data).toEqual({ items: [], pageInfo: { nextCursor: null } });
    // The same call read both ways is one request.
    expect(await call).toEqual(response.data);
    expect(fetch).toHaveBeenCalledTimes(1);
    // @ts-expect-error -- only a create that may be replayed says `created`
    expect(response.created).toBe(false);

    const without = clientAnswering(answer(204));
    const signedOut = await without.pilo.auth
      .signOut({ sessionToken: SESSION_TOKEN })
      .withResponse();
    expect(signedOut).toMatchObject({ status: 204, data: undefined, requestId: undefined });
  });

  it('tells a create from its replay', async () => {
    const event = {
      organizationId: 'org_1',
      occurredAt: '2026-12-09T10:00:00.000Z',
      items: [{ meter: 'llm.tokens', quantity: 1, dimensions: {} }],
    };
    const first = clientAnswering(answer(201, { id: 'uev_1' }));
    const created = await first.pilo.usage
      .reportEvent(event, { idempotencyKey: 'run-1' })
      .withResponse();
    expect(created).toMatchObject({ status: 201, created: true, data: { id: 'uev_1' } });
    expectTypeOf(created.created).toBeBoolean();
    // The key travels in the header: the body's field may be left out.
    expect(first.sent().headers.get('idempotency-key')).toBe('run-1');
    expect(first.sent().body).toEqual(event);

    const again = clientAnswering(answer(200, { id: 'uev_1' }));
    const replayed = await again.pilo.usage.reportEvent({ ...event, id: 'run-1' }).withResponse();
    expect(replayed).toMatchObject({ status: 200, created: false });
    expect(again.sent().headers.has('idempotency-key')).toBe(false);
  });

  it('requires by type the visitor address the contract requires', async () => {
    const { pilo, sent } = clientAnswering(answer(200, { url: 'https://provider', state: 's' }));
    await pilo.auth.startOAuth('github', { locale: 'en' }, { clientIp: '203.0.113.7' });
    expect(sent().headers.get('x-client-ip')).toBe('203.0.113.7');
    if (Math.random() < 0) {
      // @ts-expect-error -- the visitor's address is required
      await pilo.auth.startOAuth('github', { locale: 'en' });
      // @ts-expect-error -- the visitor's address is required
      await pilo.auth.resendSignUpCode({ email: 'ada@example.com' });
      // @ts-expect-error -- the visitor's address is required
      await pilo.account.resendEmailChangeCode({ sessionToken: SESSION_TOKEN });
      // @ts-expect-error -- a list is the only call that takes a page
      await pilo.organizations.get('org_1', { sessionToken: SESSION_TOKEN, limit: 1 });
    }
  });

  it('types the error codes, and leaves a code it does not know a string', async () => {
    const { pilo } = clientAnswering(
      answer(401, { code: 'INVALID_CREDENTIALS', message: 'no', requestId: 'req_1' }),
    );
    const error = await refusal(
      pilo.auth.signIn({ email: 'ada@example.com', password: 'x' }, { clientIp: '203.0.113.7' }),
    );
    expect(isPiloError(error, 'INVALID_CREDENTIALS')).toBe(true);
    if (isPiloError(error, 'INVALID_CREDENTIALS')) {
      expectTypeOf(error.code).toEqualTypeOf<'INVALID_CREDENTIALS'>();
    }
    if (isPiloError(error)) {
      // A string still: a newer Pilo may answer a code this SDK does not list.
      expectTypeOf(error.code).toBeString();
      const code: string = error.code;
      expect(code).toBe('INVALID_CREDENTIALS');
    }
    expectTypeOf<'INVALID_CREDENTIALS'>().toMatchTypeOf<ErrorCodeOf<'auth.signIn'>>();
    expectTypeOf<'TOO_MANY_ATTEMPTS'>().toMatchTypeOf<ErrorCodeOf<'auth.signIn'>>();
    expectTypeOf<'LAST_OWNER'>().not.toMatchTypeOf<ErrorCodeOf<'auth.signIn'>>();
    expectTypeOf<ErrorCodeOf<'organizations.removeMember'>>().toMatchTypeOf<PiloErrorCode>();
    expect(isPiloError(error, 'A_CODE_OF_TOMORROW')).toBe(false);
  });
});
