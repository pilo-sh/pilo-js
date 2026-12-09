import type { Pilo, PiloOptions } from './client.types.js';
import { createResources } from './generated/resources.js';
import { createTransport } from './transport.js';

/**
 * A client of one Pilo instance's runtime API, for an application's backend.
 *
 * ```ts
 * const pilo = createPilo({ baseUrl: 'https://api.example.com', apiKey: process.env.PILO_API_KEY });
 * const { session } = await pilo.auth.signIn({ email, password }, { clientIp });
 * const { items } = await pilo.organizations.list({ sessionToken: session.token });
 * ```
 */
export function createPilo(options: PiloOptions): Pilo {
  return createResources(createTransport(options));
}
