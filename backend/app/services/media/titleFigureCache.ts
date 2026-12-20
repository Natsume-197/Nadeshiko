interface Entry<T> {
  mediaId: number;
  value: T;
  bytes: number;
  expiresAt: number;
}

/**
 * Holds per-title data that is the same for every reader, up to a byte budget, so the vocabulary charts query
 * Elasticsearch and Postgres once per title instead of once per visit. Concurrent misses share one load. A load that
 * started before its title was invalidated is returned to its callers but not kept.
 */
export class TitleFigureCache<T> {
  private entries = new Map<string, Entry<T>>();
  private loads = new Map<string, Promise<T>>();
  private held = 0;
  private generation = 0;
  private titleGenerations = new Map<number, number>();

  constructor(
    private readonly budgetBytes: number,
    private readonly ttlMs: number,
    private readonly sizeOf: (value: T) => number,
  ) {}

  get(mediaId: number, key: string, load: () => Promise<T>): Promise<T> {
    const id = `${mediaId}:${key}`;
    const hit = this.entries.get(id);
    if (hit && hit.expiresAt > Date.now()) {
      this.entries.delete(id);
      this.entries.set(id, hit);
      return Promise.resolve(hit.value);
    }
    if (hit) this.remove(id, hit);
    const pending = this.loads.get(id);
    if (pending) return pending;
    const stamp = this.stamp(mediaId);
    const promise = load()
      .then((value) => {
        if (this.stamp(mediaId) === stamp) this.store(id, mediaId, value);
        return value;
      })
      .finally(() => {
        if (this.loads.get(id) === promise) this.loads.delete(id);
      });
    this.loads.set(id, promise);
    return promise;
  }

  /** Forget one title, or every title when no id is given. */
  invalidate(mediaId?: number): void {
    if (mediaId === undefined) {
      this.generation++;
      this.entries.clear();
      this.loads.clear();
      this.held = 0;
      return;
    }
    this.titleGenerations.set(mediaId, (this.titleGenerations.get(mediaId) ?? 0) + 1);
    for (const [id, entry] of this.entries) if (entry.mediaId === mediaId) this.remove(id, entry);
    const prefix = `${mediaId}:`;
    for (const id of this.loads.keys()) if (id.startsWith(prefix)) this.loads.delete(id);
  }

  get bytes(): number {
    return this.held;
  }

  private stamp(mediaId: number): string {
    return `${this.generation}:${this.titleGenerations.get(mediaId) ?? 0}`;
  }

  private store(id: string, mediaId: number, value: T): void {
    const previous = this.entries.get(id);
    if (previous) this.remove(id, previous);
    const bytes = this.sizeOf(value);
    if (bytes > this.budgetBytes) return;
    for (const [oldest, entry] of this.entries) {
      if (this.held + bytes <= this.budgetBytes) break;
      this.remove(oldest, entry);
    }
    this.entries.set(id, { mediaId, value, bytes, expiresAt: Date.now() + this.ttlMs });
    this.held += bytes;
  }

  private remove(id: string, entry: Entry<T>): void {
    this.entries.delete(id);
    this.held -= entry.bytes;
  }
}
