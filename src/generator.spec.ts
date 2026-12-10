import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The generation scripts are plain modules (sdks/scripts): typed here by what the tests read.
interface PlannedOperation {
  id: string;
  group: string;
  name: string;
  route: string;
  pathParameters: string[];
  query: { name: string }[];
  paginated: boolean;
  replays: boolean;
  acceptsIdempotencyKey: boolean;
  needsClientIp: boolean;
  errors: { status: number; codes: string[] }[];
}
interface Plan {
  operations: PlannedOperation[];
  models: { name: string }[];
  codes: string[];
}
type Document = Record<string, unknown>;
const scripts = '../../scripts/lib';
const { planOf } = (await import(`${scripts}/plan.mjs`)) as { planOf(document: Document): Plan };
const { runtimeContract } = (await import(`${scripts}/runtime-contract.mjs`)) as {
  runtimeContract(document: Document): Document & { components: { schemas: Document } };
};

const contract = JSON.parse(
  readFileSync(new URL('../../../apps/api/openapi.json', import.meta.url), 'utf8'),
) as Document;

const error = (codes: string[]) => ({
  description: 'Refused.',
  content: {
    'application/json': {
      schema: {
        allOf: [
          { $ref: '#/components/schemas/Error' },
          { type: 'object', properties: { code: { type: 'string', enum: codes } } },
        ],
      },
    },
  },
});
// A contract of one runtime operation, as apps/api writes them.
function documentOf(operation: Document, path = '/v1/things/{thingId}'): Document {
  return {
    openapi: '3.1.0',
    info: { title: 'Pilo API', version: '1' },
    'x-tagGroups': [
      { name: 'Runtime API', tags: ['Things'] },
      { name: 'Admin API', tags: ['Admin'] },
    ],
    tags: [{ name: 'Things' }, { name: 'Admin' }],
    paths: {
      [path]: {
        get: {
          operationId: 'things.get',
          tags: ['Things'],
          security: [{ 'api-key': ['things.read'] }],
          responses: {
            200: {
              description: '',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/Thing' } } },
            },
            401: error(['UNAUTHENTICATED']),
          },
          ...operation,
        },
      },
      '/v1/admin/things': {
        get: {
          operationId: 'ThingsAdminController_list',
          tags: ['Admin'],
          security: [{ 'admin-token': [] }],
          responses: { 200: { description: '' } },
        },
      },
    },
    components: {
      securitySchemes: { 'api-key': { type: 'http', scheme: 'bearer' } },
      schemas: {
        Thing: {
          type: 'object',
          properties: { id: { type: 'string' }, owner: { $ref: '#/components/schemas/Owner' } },
          required: ['id', 'owner'],
        },
        Owner: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
        Unused: { type: 'object', properties: { secret: { type: 'string' } } },
        Error: { type: 'object', properties: { code: { type: 'string' } } },
      },
    },
  };
}
const plan = (operation: Document = {}, path?: string) =>
  planOf(runtimeContract(documentOf(operation, path)));

describe('the SDK generation', () => {
  it('names operations and models after the contract alone', () => {
    const { operations, models, codes } = plan();
    expect(operations).toMatchObject([
      { id: 'things.get', group: 'things', name: 'get', pathParameters: ['thingId'] },
    ]);
    // The models are the contract's named schemas, the error envelope aside.
    expect(models.map((model) => model.name)).toEqual(['Thing', 'Owner']);
    expect(operations[0]?.errors).toEqual([{ status: 401, codes: ['UNAUTHENTICATED'] }]);
    expect(codes).toEqual(['UNAUTHENTICATED']);
  });

  it('carries only the schemas the runtime operations reference', () => {
    const { components } = runtimeContract(documentOf({}));
    expect(Object.keys(components.schemas).toSorted()).toEqual(['Error', 'Owner', 'Thing']);
  });

  it('stops on a runtime operation the contract did not finish', () => {
    expect(() => plan({ operationId: 'ThingsController_get' })).toThrow(/operationId/);
    expect(() => plan({}, '/v1/things/{id}')).toThrow(/path parameter/);
    expect(() =>
      plan({ responses: { 200: { description: '' }, 404: { description: 'Not found.' } } }),
    ).toThrow(/does not declare its codes/);
    expect(() =>
      plan({
        parameters: [{ name: 'x-csrf-token', in: 'header', required: true }],
      }),
    ).toThrow(/not one the SDKs send/);
    expect(() =>
      plan({
        responses: {
          200: {
            description: '',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Missing' } } },
          },
        },
      }),
    ).toThrow(/not declared/);
    expect(() => plan({ tags: ['Things', 'Admin'] })).toThrow(/several audiences/);
  });

  it('reads pagination, idempotency, replays and required headers from the contract', () => {
    const { operations } = planOf(runtimeContract(contract));
    const named = Object.fromEntries(operations.map((operation) => [operation.id, operation]));
    expect(operations.length).toBeGreaterThan(90);
    expect(named['organizations.listMembers']).toMatchObject({
      paginated: true,
      query: [],
      pathParameters: ['organizationId'],
    });
    // A list with a query of its own keeps it; the page is an option of the call.
    expect(named['catalog.listProducts']?.query.map((parameter) => parameter.name)).toEqual([
      'locale',
      'market',
    ]);
    expect(named['catalog.getProduct']?.paginated).toBe(false);
    expect(
      operations.filter((operation) => operation.replays).map((operation) => operation.id),
    ).toEqual(
      expect.arrayContaining([
        'usage.reportEvent',
        'usage.reserveCredits',
        'earlyAccess.request',
        'organizations.requestAccess',
        'projects.requestAccess',
      ]),
    );
    expect(
      operations
        .filter((operation) => operation.acceptsIdempotencyKey)
        .map((operation) => operation.id)
        .toSorted(),
    ).toEqual(['usage.reportEvent', 'usage.reserveCredits']);
    expect(named['auth.startOAuth']?.needsClientIp).toBe(true);
    expect(operations.every((operation) => operation.errors.length > 0)).toBe(true);
  });
});
