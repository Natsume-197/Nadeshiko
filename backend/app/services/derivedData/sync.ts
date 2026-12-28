/**
 * The engine behind `npm run data:sync`: rebuild the derived datasets that are out of date, in registry order.
 *
 * A dataset is out of date when
 * - it was never built (no stamp and no data),
 * - its declared `version` differs from the stamped one,
 * - one of `dependsOn` was built after it, or
 * - its own `isStale` check says so (for data a version cannot describe, like sentences parsed by an older parser).
 *
 * Data that exists but has no stamp (a database built before data:sync, or by hand) is adopted as current: stamped
 * without a rebuild, as is a dataset with no version, which only its own check can call stale. Its `isStale` check still
 * runs, and if this same pass rebuilt something it depends on, it is rebuilt too: it was made from the old one. Each
 * build stamps the time it started, so a dataset rebuilt now makes everything that depends on it out of date in the
 * same pass. Nothing here spawns processes or touches a database directly: the caller passes `run` and the stamp
 * stores, so the rules are testable on their own.
 */

export interface Stamp {
  version: string;
  builtAt: Date;
}

export interface StampStore {
  get(name: string): Promise<Stamp | null>;
  set(name: string, stamp: Stamp): Promise<void>;
}

/** Why a build runs. `full` is false only when the dataset's own check found an incremental change. */
export interface BuildReason {
  reasons: string[];
  full: boolean;
  /** The stamp recorded before this rebuild, or null when never built. */
  previousStamp: Stamp | null;
  /** True when the dataset was never built or its own declared version changed (not merely a dependency). */
  versionChanged: boolean;
}

export interface DerivedDataset<Ctx> {
  name: string;
  /** Bump to rebuild the dataset everywhere on the next sync. A function for versions read from content. */
  version?: number | ((ctx: Ctx) => string | Promise<string>);
  dependsOn?: readonly string[];
  /** Files whose changes usually need a version bump; `scripts/check-derived-versions.mjs` warns before a push. */
  sources?: readonly string[];
  /** True when data exists, so a dataset with no stamp is adopted instead of rebuilt. */
  hasData?: (ctx: Ctx) => Promise<boolean>;
  /** A reason the data is out of date that no version can tell, or null. */
  isStale?: (ctx: Ctx) => Promise<string | null>;
  /** Commands that rebuild it, run in order. */
  commands: (ctx: Ctx, reason: BuildReason) => string[][] | Promise<string[][]>;
  /** Where the stamp lives, when not in the default store (the search index keeps its own). */
  stamps?: (ctx: Ctx) => StampStore;
}

/** Data built outside data:sync (the weekly dictionary refresh): only its build time counts, for `dependsOn`. */
export interface ExternalDataset<Ctx> {
  name: string;
  external: true;
  builtAt: (ctx: Ctx) => Promise<Date | null>;
}

export type RegistryEntry<Ctx> = DerivedDataset<Ctx> | ExternalDataset<Ctx>;

export type Action =
  | { name: string; action: 'current' }
  | { name: string; action: 'adopt'; version: string }
  | { name: string; action: 'build'; version: string; reasons: string[]; full: boolean; commands: string[][] };

export interface SyncOptions<Ctx> {
  ctx: Ctx;
  registry: readonly RegistryEntry<Ctx>[];
  stamps: StampStore;
  /** Run one command; reject on failure. */
  run: (command: string[]) => Promise<void>;
  dryRun?: boolean;
  now?: () => Date;
  log?: (action: Action) => void;
}

const EPOCH = new Date(0);

function isExternal<Ctx>(entry: RegistryEntry<Ctx>): entry is ExternalDataset<Ctx> {
  return 'external' in entry;
}

async function declaredVersion<Ctx>(dataset: DerivedDataset<Ctx>, ctx: Ctx): Promise<string> {
  if (dataset.version === undefined) return '0';
  return typeof dataset.version === 'number' ? String(dataset.version) : await dataset.version(ctx);
}

/** Registry mistakes fail before anything runs: unknown or later dependencies, duplicate names. */
export function validateRegistry<Ctx>(registry: readonly RegistryEntry<Ctx>[]): void {
  const seen = new Set<string>();
  for (const entry of registry) {
    if (seen.has(entry.name)) throw new Error(`Derived dataset '${entry.name}' is declared twice`);
    if (!isExternal(entry)) {
      for (const dependency of entry.dependsOn ?? []) {
        if (!seen.has(dependency)) {
          throw new Error(`'${entry.name}' depends on '${dependency}', which must be declared before it`);
        }
      }
    }
    seen.add(entry.name);
  }
}

export async function syncDerivedData<Ctx>(options: SyncOptions<Ctx>): Promise<Action[]> {
  const { ctx, registry, stamps, run, dryRun = false, now = () => new Date(), log } = options;
  validateRegistry(registry);

  const builtAt = new Map<string, Date>();
  const rebuilt = new Set<string>();
  const actions: Action[] = [];
  const record = (action: Action) => {
    actions.push(action);
    log?.(action);
  };

  for (const entry of registry) {
    if (isExternal(entry)) {
      builtAt.set(entry.name, (await entry.builtAt(ctx)) ?? EPOCH);
      continue;
    }

    const store = entry.stamps ? entry.stamps(ctx) : stamps;
    const version = await declaredVersion(entry, ctx);
    const stamp = await store.get(entry.name);
    const reasons: string[] = [];
    let full = false;
    let adopted = false;
    let versionChanged = false;

    if (!stamp) {
      // A dataset judged only by its own check (no version) has nothing a missing stamp could mean.
      if (entry.version === undefined || (entry.hasData && (await entry.hasData(ctx)))) {
        adopted = true;
        for (const dependency of entry.version === undefined ? [] : (entry.dependsOn ?? [])) {
          if (!rebuilt.has(dependency)) continue;
          reasons.push(`${dependency} is newer`);
          full = true;
        }
      } else {
        reasons.push('never built');
        full = true;
        versionChanged = true;
      }
    } else {
      if (entry.version !== undefined && stamp.version !== version) {
        reasons.push(`version ${stamp.version} → ${version}`);
        versionChanged = true;
      }
      for (const dependency of entry.dependsOn ?? []) {
        if ((builtAt.get(dependency) ?? EPOCH) > stamp.builtAt) {
          reasons.push(`${dependency} is newer`);
          full = true;
        }
      }
    }

    const staleReason = entry.isStale ? await entry.isStale(ctx) : null;
    if (staleReason) reasons.push(staleReason);

    if (reasons.length === 0) {
      if (adopted) {
        const at = now();
        if (!dryRun) await store.set(entry.name, { version, builtAt: at });
        builtAt.set(entry.name, at);
        record({ name: entry.name, action: 'adopt', version });
      } else {
        builtAt.set(entry.name, stamp?.builtAt ?? EPOCH);
        record({ name: entry.name, action: 'current' });
      }
      continue;
    }

    const startedAt = now();
    const commands = await entry.commands(ctx, { reasons, full, previousStamp: stamp, versionChanged });
    record({ name: entry.name, action: 'build', version, reasons, full, commands });
    if (!dryRun) {
      for (const command of commands) await run(command);
      await store.set(entry.name, { version, builtAt: startedAt });
    }
    builtAt.set(entry.name, startedAt);
    rebuilt.add(entry.name);
  }

  return actions;
}
