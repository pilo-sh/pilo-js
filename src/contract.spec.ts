import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createPilo } from './index.js';

interface Operation {
  tags?: string[];
}
interface Contract {
  paths: Record<string, Record<string, Operation>>;
  'x-tagGroups': { name: string; tags: string[] }[];
}

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

// The whole contract, every audience: read here on its own, not through the generator's filter.
const contract = JSON.parse(read('apps/api/openapi.json')) as Contract;
const audienceOf = (operation: Operation) =>
  contract['x-tagGroups'].find((group) => group.tags.includes(operation.tags?.[0] ?? ''))?.name;
const operations = Object.entries(contract.paths).flatMap(([path, item]) =>
  Object.entries(item).map(([method, operation]) => ({
    path,
    method: method.toUpperCase(),
    audience: audienceOf(operation),
  })),
);
const runtime = operations.filter((operation) => operation.audience === 'Runtime API');
const foreign = operations.filter((operation) => operation.audience !== 'Runtime API');

const generated = {
  'typescript types': read('sdks/typescript/src/generated/runtime-api.types.ts'),
  'typescript models': read('sdks/typescript/src/generated/models.types.ts'),
  'typescript resources': read('sdks/typescript/src/generated/resources.ts'),
  'go models': read('sdks/go/models_gen.go'),
  'go services': read('sdks/go/services_gen.go'),
  'go codes': read('sdks/go/codes_gen.go'),
};

// The paths a generated file names, as it quotes them.
const pathsIn = (content: string) =>
  new Set([...content.matchAll(/["'](\/(?:v1|health)[^"']*)["']/g)].map((match) => match[1]));

describe('the SDKs and the contract', () => {
  it('finds each audience in the contract', () => {
    expect(runtime.length).toBeGreaterThan(50);
    expect(foreign.some((operation) => operation.audience === 'Admin API')).toBe(true);
    expect(foreign.some((operation) => operation.audience === 'Operator API')).toBe(true);
    expect(foreign.some((operation) => operation.audience === 'Public')).toBe(true);
    expect(foreign.every((operation) => operation.audience !== undefined)).toBe(true);
  });

  it.each(Object.entries(generated))('names no path of another audience in %s', (_, content) => {
    const runtimePaths = new Set(runtime.map((operation) => operation.path));
    const named = [...pathsIn(content)];
    expect(named.filter((path) => !runtimePaths.has(path ?? ''))).toEqual([]);
    expect(content).not.toMatch(/\/v1\/(admin|operator)\b/);
  });

  it.each(Object.entries(generated))(
    'carries nothing of the admin or operator APIs in %s',
    (_, content) => {
      // Their credentials, headers and scopes (docs/API.md → Authentication).
      expect(content).not.toMatch(
        /admin-(token|session)|operator-key|x-csrf-token|x-pilo-application/i,
      );
      expect(content).not.toMatch(/\badmin\.[a-z-]+\.(read|write|manage|configure|grant)\b/);
      expect(content).not.toMatch(/OPERATOR_API_KEY|ADMIN_SECRET/);
    },
  );

  it.each(['typescript resources', 'go services'] as const)(
    'has one method per runtime operation in %s',
    (file) => {
      const calls = [
        ...generated[file].matchAll(
          /(?:'|Method)(GET|POST|PUT|PATCH|DELETE)'?, ["'](\/v1[^"']*)["']/gi,
        ),
      ].map((match) => `${match[1]?.toUpperCase()} ${match[2]}`);
      expect(calls.toSorted()).toEqual(
        runtime.map((operation) => `${operation.method} ${operation.path}`).toSorted(),
      );
    },
  );

  it('exposes the resources as methods of the client', () => {
    const pilo = createPilo({ baseUrl: 'https://api.example.com', apiKey: 'sk_test' });
    const methods = Object.values(pilo).flatMap((resource) => Object.values(resource));
    expect(methods).toHaveLength(runtime.length);
    expect(methods.every((method) => typeof method === 'function')).toBe(true);
  });
});
