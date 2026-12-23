import { describe, expect, test, vi } from 'vitest';

vi.stubGlobal('defineNitroPlugin', (fn: unknown) => fn);

type Hook = (...args: unknown[]) => void;

async function install() {
  const hooks = new Map<string, Hook>();
  const plugin = (await import('./07-server-timing')).default as unknown as (app: unknown) => void;
  plugin({ hooks: { hook: (name: string, fn: Hook) => hooks.set(name, fn) } });
  return hooks;
}

describe('the page’s Server-Timing header', () => {
  test('reports the whole render and each lookup it waited for', async () => {
    const hooks = await install();
    const now = vi.spyOn(performance, 'now').mockReturnValueOnce(1000).mockReturnValueOnce(3150);
    const event = { context: {} as Record<string, unknown> };
    hooks.get('request')?.(event);
    event.context.serverTiming = [{ name: 'episode-stats', dur: 1830.74 }];
    const response = { headers: { 'content-type': 'text/html' } as Record<string, string> };

    hooks.get('render:response')?.(response, { event });

    expect(response.headers).toEqual({
      'content-type': 'text/html',
      'Server-Timing': 'ssr;dur=2150, episode-stats;dur=1830.7',
    });
    now.mockRestore();
  });

  test('adds nothing to a response whose request it did not see start', async () => {
    const hooks = await install();
    const response = { headers: {} as Record<string, string> };

    hooks.get('render:response')?.(response, { event: { context: {} } });

    expect(response.headers).toEqual({});
  });
});
