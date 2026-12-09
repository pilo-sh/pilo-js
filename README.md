# @pilo-sh/sdk

TypeScript SDK of the Pilo runtime API, for an application's backend: typed operations generated from the API's OpenAPI contract, one error type for the API's error envelope, and the verification of Pilo's signed webhooks. ESM, no dependency: `fetch` and Web Crypto only (Node 20+, edge runtimes).

```ts
import { createPilo } from '@pilo-sh/sdk';

const pilo = createPilo({ baseUrl: 'https://api.example.com', apiKey: process.env.PILO_API_KEY! });

const { session } = await pilo.auth.signIn({ email, password }, { clientIp });
const { items } = await pilo.organizations.list({ sessionToken: session.token });
```

The API key is a secret: do not ship this SDK's client to a browser.

Guide (flows, errors, webhooks, what is not covered): [`docs/SDK.md`](GUIDE.md).

`src/generated/` is generated from `apps/api/openapi.json` by `pnpm sdks:generate`: do not edit it.
