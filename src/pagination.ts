import type { PageOptions, PiloPage } from './client.types.js';

/**
 * Every item of a list, page after page: one request per page, made as the loop advances.
 *
 * ```ts
 * for await (const member of paginate((page) =>
 *   pilo.organizations.listMembers(organizationId, { sessionToken, ...page }),
 * )) {
 *   // …
 * }
 * ```
 *
 * `page` holds the cursor to pass on; add a `limit` beside it to choose the page size.
 */
export async function* paginate<T>(
  list: (page: Pick<PageOptions, 'cursor'>) => PromiseLike<PiloPage<T>>,
): AsyncGenerator<T, void, undefined> {
  let cursor: string | undefined;
  do {
    // oxlint-disable-next-line no-await-in-loop -- one page after the other, by design
    const page = await list(cursor === undefined ? {} : { cursor });
    yield* page.items;
    cursor = page.pageInfo.nextCursor ?? undefined;
  } while (cursor !== undefined);
}
