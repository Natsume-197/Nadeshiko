import { describe, expect, it, vi } from 'vitest';
import { observeQueueSizes } from '@app/workers/workerInstrumentation';

describe('observeQueueSizes', () => {
  it('fetches all requested queues in one batch call and observes their states', async () => {
    const getQueues = vi.fn(async () => [
      { name: 'known', queuedCount: 2, activeCount: 3, deferredCount: 4 },
      { name: 'unrequested', queuedCount: 9, activeCount: 9, deferredCount: 9 },
    ]);

    const observe = vi.fn();
    await observeQueueSizes({ getQueues } as any, ['known', 'missing'], { observe });

    expect(getQueues).toHaveBeenCalledTimes(1);
    expect(getQueues).toHaveBeenCalledWith(['known', 'missing']);
    expect(observe).toHaveBeenCalledTimes(3);
    expect(observe).toHaveBeenCalledWith(2, { 'pgboss.queue': 'known', 'pgboss.state': 'queued' });
    expect(observe).toHaveBeenCalledWith(3, { 'pgboss.queue': 'known', 'pgboss.state': 'active' });
    expect(observe).toHaveBeenCalledWith(4, { 'pgboss.queue': 'known', 'pgboss.state': 'deferred' });
  });

  it('swallows batch lookup failures without throwing during metric collection', async () => {
    const getQueues = vi.fn(async () => {
      throw new Error('database busy');
    });

    const observe = vi.fn();
    await expect(observeQueueSizes({ getQueues } as any, ['known'], { observe })).resolves.toBeUndefined();
    expect(observe).not.toHaveBeenCalled();
  });
});
