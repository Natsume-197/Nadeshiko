export interface PaginationMeta {
  hasMore: boolean;
  cursor: string | null;
}

/**
 * Async generator that iterates through all pages of a paginated endpoint,
 * yielding individual items.
 *
 * @example
 * ```ts
 * for await (const segment of paginate(
 *   (opts) => client.search(opts),
 *   { body: { query: { search: '猫' } } },
 *   (data) => ({ items: data.segments, pagination: data.pagination }),
 * )) {
 *   console.log(segment);
 * }
 * ```
 */
export type PaginateOptions = Record<string, unknown> & {
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
};

export async function* paginate<TData, TItem, TOptions extends PaginateOptions = PaginateOptions>(
  fn: (options: TOptions) => Promise<{ data: TData } | { error: unknown }>,
  options: TOptions,
  extract: (data: TData) => { items: TItem[]; pagination: PaginationMeta },
): AsyncGenerator<TItem, void, unknown> {
  let callOptions: TOptions = options;

  while (true) {
    const result = await fn(callOptions);

    if ('error' in result && result.error !== undefined) {
      throw result.error;
    }

    const { items, pagination } = extract((result as { data: TData }).data);

    for (const item of items) {
      yield item;
    }

    if (!pagination.hasMore || pagination.cursor === null) break;
    callOptions = patchCursor(options, pagination.cursor) as TOptions;
  }
}

function patchCursor(options: PaginateOptions, cursor: string): PaginateOptions {
  if (options.body !== undefined) {
    return { ...options, body: { ...options.body, cursor } };
  }
  if (options.query !== undefined) {
    return { ...options, query: { ...options.query, cursor } };
  }
  return { ...options, body: { cursor } };
}

/**
 * Async generator for paginating with flattened parameters.
 * Unlike `paginate()`, this merges the cursor directly into the flat params
 * object, then passes the result to `fn` which repacks into the SDK call format.
 *
 * Used by the `client.search.paginate()` built-in pagination.
 */
export async function* flatPaginate<TData, TItem, TParams extends Record<string, unknown> = Record<string, unknown>>(
  params: TParams,
  fn: (flatParams: TParams & { cursor?: string }) => Promise<{ data: TData } | { error: unknown }>,
  extract: (data: TData) => { items: TItem[]; pagination: PaginationMeta },
): AsyncGenerator<TItem, void, unknown> {
  let flat: TParams & { cursor?: string } = params;

  while (true) {
    const result = await fn(flat);

    if ('error' in result && result.error !== undefined) {
      throw result.error;
    }

    const { items, pagination } = extract((result as { data: TData }).data);

    for (const item of items) {
      yield item;
    }

    if (!pagination.hasMore || pagination.cursor === null) break;
    flat = { ...params, cursor: pagination.cursor };
  }
}
