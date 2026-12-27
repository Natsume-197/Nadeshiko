import { afterEach, describe, expect, it } from 'vitest';
import { runNode } from '../../bin/lib/runNode';

const never = new AbortController().signal;
const run = (script: string, { timeoutMs = 20_000, signal = never } = {}, flags: string[] = []) =>
  runNode([...flags, '-e', script], { timeoutMs, signal });

describe('runNode', () => {
  const nodeOptions = process.env.NODE_OPTIONS;
  afterEach(() => {
    if (nodeOptions === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = nodeOptions;
  });

  it('waits until the script ends well', async () => {
    const startedAt = Date.now();
    await expect(run('setTimeout(() => {}, 300)')).resolves.toBeUndefined();
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(300);
  });

  it.each([
    ['ends badly', 'process.exitCode = 3', /ended with 3$/],
    ['is killed from outside', 'process.kill(process.pid, "SIGKILL")', /ended with SIGKILL$/],
    ['crashes in native code', 'process.kill(process.pid, "SIGSEGV")', /ended with SIGSEGV$/],
  ])('says so when it %s, and goes on', async (_what, script, message) => {
    await expect(run(script)).rejects.toThrow(message);
  });

  it.each([
    ['waits for something that never comes', 'setInterval(() => {}, 1000)'],
    ['never lets go of the processor', 'process.on("SIGTERM", () => {}); for (;;);'],
  ])('kills one that %s when its time is over', async (_what, script) => {
    const startedAt = Date.now();
    await expect(run(script, { timeoutMs: 500 })).rejects.toThrow(/ended with SIGKILL$/);
    expect(Date.now() - startedAt).toBeLessThan(5_000);
  });

  it('kills it when this process has to stop', async () => {
    const stopping = new AbortController();
    const running = run('setInterval(() => {}, 1000)', { signal: stopping.signal });
    setTimeout(() => stopping.abort(), 200);
    await expect(running).rejects.toThrow('aborted');
  });

  it('gives it the memory it is told, and not the one of the image', async () => {
    process.env.NODE_OPTIONS = '--max-old-space-size=1024';
    const check = 'process.exitCode = require("v8").getHeapStatistics().heap_size_limit < 2 ** 28 ? 0 : 1';
    await expect(run(check, {}, ['--max-old-space-size=128'])).resolves.toBeUndefined();
  });
});
