export type Answer = { status: number; body?: unknown };
export interface PretendServer {
  /** Null when it knows nothing of this address. */
  answer(method: string, path: string, body?: unknown): Answer | null | Promise<Answer | null>;
}

/** `$fetch` with these servers behind it, for `vi.stubGlobal`: the first that knows the address answers. */
export const fetchFrom =
  (...servers: PretendServer[]) =>
  // `any` like the real one: whoever asks says what they expect.
  async (path: string, { method = 'GET', body }: { method?: string; body?: unknown } = {}): Promise<any> => {
    for (const server of servers) {
      const answer = await server.answer(method, path, typeof body === 'string' ? JSON.parse(body) : body);
      if (!answer) continue;
      const { status } = answer;
      if (status >= 400) throw Object.assign(new Error(`${status} ${method} ${path}`), { status, statusCode: status });
      return answer.body;
    }
    throw new Error(`nobody answers ${method} ${path}`);
  };
