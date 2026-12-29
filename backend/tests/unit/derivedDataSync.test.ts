import { describe, expect, it } from 'vitest';
import {
  type RegistryEntry,
  type Stamp,
  type StampStore,
  syncDerivedData,
  validateRegistry,
} from '@app/services/derivedData/sync';

type Ctx = Record<string, never>;

function memoryStamps(initial: Record<string, Stamp> = {}): StampStore & { data: Map<string, Stamp> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    get: async (name) => data.get(name) ?? null,
    set: async (name, stamp) => void data.set(name, stamp),
  };
}

const at = (iso: string) => new Date(iso);

/** Ticks one second per call, so each build gets a later start time than the last. */
function clock(start = '2026-12-10T00:00:00Z') {
  let t = new Date(start).getTime();
  return () => new Date((t += 1000));
}

async function sync(registry: RegistryEntry<Ctx>[], stamps: StampStore, dryRun = false) {
  const ran: string[] = [];
  const actions = await syncDerivedData<Ctx>({
    ctx: {},
    registry,
    stamps,
    dryRun,
    now: clock(),
    run: async (command) => void ran.push(command.join(' ')),
  });
  return { actions, ran };
}

const dataset = (name: string, extra: Partial<RegistryEntry<Ctx>> = {}): RegistryEntry<Ctx> =>
  ({ name, version: 1, commands: () => [['build', name]], ...extra }) as RegistryEntry<Ctx>;

describe('syncDerivedData', () => {
  it('builds a dataset that was never built and has no data, and stamps it', async () => {
    const stamps = memoryStamps();
    const { ran, actions } = await sync([dataset('a', { hasData: async () => false })], stamps);
    expect(ran).toEqual(['build a']);
    expect(actions[0]).toMatchObject({ action: 'build', reasons: ['never built'], full: true });
    expect(stamps.data.get('a')?.version).toBe('1');
  });

  it('adopts existing data with no stamp instead of rebuilding it', async () => {
    const stamps = memoryStamps();
    const { ran, actions } = await sync([dataset('a', { hasData: async () => true })], stamps);
    expect(ran).toEqual([]);
    expect(actions[0]).toMatchObject({ action: 'adopt', version: '1' });
    expect(stamps.data.get('a')?.version).toBe('1');
  });

  it('does not adopt data made from something that this pass rebuilt', async () => {
    const stamps = memoryStamps({ tokens: { version: '1', builtAt: at('2026-12-01T00:00:00Z') } });
    const hasData = async () => true;
    const { ran, actions } = await sync(
      [
        dataset('tokens', { version: 2 }),
        dataset('index', { dependsOn: ['tokens'], hasData }),
        dataset('checked', { version: undefined, dependsOn: ['tokens'], isStale: async () => null }),
      ],
      stamps,
    );
    expect(ran).toEqual(['build tokens', 'build index']);
    expect(actions[1]).toMatchObject({ reasons: ['tokens is newer'], full: true });
    expect(actions[2]).toMatchObject({ action: 'adopt' });
  });

  it('leaves a current dataset alone', async () => {
    const stamps = memoryStamps({ a: { version: '1', builtAt: at('2026-12-01T00:00:00Z') } });
    const { ran, actions } = await sync([dataset('a')], stamps);
    expect(ran).toEqual([]);
    expect(actions[0]).toEqual({ name: 'a', action: 'current' });
  });

  it('rebuilds on a version bump', async () => {
    const stamps = memoryStamps({ a: { version: '1', builtAt: at('2026-12-01T00:00:00Z') } });
    const { ran, actions } = await sync([dataset('a', { version: 2 })], stamps);
    expect(ran).toEqual(['build a']);
    expect(actions[0]).toMatchObject({ reasons: ['version 1 → 2'], full: false });
    expect(stamps.data.get('a')?.version).toBe('2');
  });

  it('cascades a rebuild to what depends on it in the same pass', async () => {
    const old = at('2026-12-01T00:00:00Z');
    const stamps = memoryStamps({ a: { version: '1', builtAt: old }, b: { version: '1', builtAt: old } });
    const { ran, actions } = await sync([dataset('a', { version: 2 }), dataset('b', { dependsOn: ['a'] })], stamps);
    expect(ran).toEqual(['build a', 'build b']);
    expect(actions[1]).toMatchObject({ reasons: ['a is newer'], full: true });
  });

  it('rebuilds a dataset whose external source was refreshed after it', async () => {
    const stamps = memoryStamps({ b: { version: '1', builtAt: at('2026-12-01T00:00:00Z') } });
    const registry: RegistryEntry<Ctx>[] = [
      { name: 'dict', external: true, builtAt: async () => at('2026-12-08T07:00:00Z') },
      dataset('b', { dependsOn: ['dict'] }),
    ];
    const { ran } = await sync(registry, stamps);
    expect(ran).toEqual(['build b']);
  });

  it('runs an incremental build when only the dataset check finds something', async () => {
    const stamps = memoryStamps({ g: { version: '1', builtAt: at('2026-12-01T00:00:00Z') } });
    const { actions } = await sync([dataset('g', { isStale: async () => 'untagged points' })], stamps);
    expect(actions[0]).toMatchObject({ action: 'build', reasons: ['untagged points'], full: false });
  });

  it('judges a dataset with no version only by its own check', async () => {
    const stamps = memoryStamps();
    const tokens = dataset('tokens', { version: undefined, isStale: async () => null });
    const { ran, actions } = await sync([tokens], stamps);
    expect(ran).toEqual([]);
    expect(actions[0]).toMatchObject({ action: 'adopt' });
  });

  it('still runs the check of adopted data', async () => {
    const stamps = memoryStamps();
    const { actions } = await sync(
      [dataset('g', { hasData: async () => true, isStale: async () => 'untagged points' })],
      stamps,
    );
    expect(actions[0]).toMatchObject({ action: 'build', full: false });
  });

  it('writes nothing on a dry run but still cascades the plan', async () => {
    const old = at('2026-12-01T00:00:00Z');
    const stamps = memoryStamps({ a: { version: '1', builtAt: old }, b: { version: '1', builtAt: old } });
    const { ran, actions } = await sync(
      [dataset('a', { version: 2 }), dataset('b', { dependsOn: ['a'] })],
      stamps,
      true,
    );
    expect(ran).toEqual([]);
    expect(actions.map((a) => a.action)).toEqual(['build', 'build']);
    expect(stamps.data.get('a')?.version).toBe('1');
  });

  it('keeps the old stamp when a build fails, so the next sync retries it', async () => {
    const stamps = memoryStamps({ a: { version: '1', builtAt: at('2026-12-01T00:00:00Z') } });
    await expect(
      syncDerivedData<Ctx>({
        ctx: {},
        registry: [dataset('a', { version: 2 })],
        stamps,
        run: async () => {
          throw new Error('boom');
        },
      }),
    ).rejects.toThrow('boom');
    expect(stamps.data.get('a')?.version).toBe('1');
  });

  it('uses a dataset’s own stamp store when it has one', async () => {
    const own = memoryStamps();
    const shared = memoryStamps();
    await sync([dataset('index', { hasData: async () => false, stamps: () => own })], shared);
    expect(own.data.has('index')).toBe(true);
    expect(shared.data.has('index')).toBe(false);
  });

  it('passes previousStamp and versionChanged so dependants can choose incremental sync vs full rebuild', async () => {
    const old = at('2026-12-01T00:00:00Z');
    const stamps = memoryStamps({ a: { version: '1', builtAt: old }, b: { version: '1', builtAt: old } });
    const seen: Array<{ previousStamp: Stamp | null; versionChanged: boolean; full: boolean }> = [];
    await sync(
      [
        dataset('a', { version: 2 }),
        dataset('b', {
          dependsOn: ['a'],
          commands: (_ctx, reason) => {
            seen.push({
              previousStamp: reason.previousStamp,
              versionChanged: reason.versionChanged,
              full: reason.full,
            });
            return [['sync-changed', 'b']];
          },
        }),
      ],
      stamps,
    );
    expect(seen).toEqual([{ previousStamp: { version: '1', builtAt: old }, versionChanged: false, full: true }]);
  });
});

describe('validateRegistry', () => {
  it('rejects a dependency declared after its dependant', () => {
    expect(() => validateRegistry([dataset('b', { dependsOn: ['a'] }), dataset('a')])).toThrow(/declared before/);
  });

  it('rejects a duplicate name', () => {
    expect(() => validateRegistry([dataset('a'), dataset('a')])).toThrow(/twice/);
  });
});
