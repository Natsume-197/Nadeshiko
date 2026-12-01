import { packWordIdSet } from '@app/services/search/segmentDocument/comprehensionFilter';
import type { CachedUserVocabulary } from './types';

const MAX_CACHED_PROFILES = 1_000;

/**
 * In-process LRU cache of merged user vocabulary profiles, keyed by `userId:revision`.
 * Keeps ~1,000 active readers in ~30 MB RAM so search never hits Postgres for unchanged profiles.
 * Never shared across users or exposed to HTTP/CDN caches.
 */
class VocabularyProfileCache {
  private readonly map = new Map<string, CachedUserVocabulary>();

  private key(userId: number, revision: number): string {
    return `${userId}:${revision}`;
  }

  get(userId: number, revision: number): CachedUserVocabulary | undefined {
    const k = this.key(userId, revision);
    const hit = this.map.get(k);
    if (!hit) return undefined;
    // Refresh LRU order
    this.map.delete(k);
    this.map.set(k, hit);
    return hit;
  }

  set(
    userId: number,
    revision: number,
    knownIds: readonly number[],
    ignoredIds: readonly number[],
  ): CachedUserVocabulary {
    // Evict any older cached revisions for this user so a stale auth-cache revision can never serve old words.
    const prefix = `${userId}:`;
    for (const existingKey of this.map.keys()) {
      if (existingKey.startsWith(prefix)) {
        this.map.delete(existingKey);
      }
    }

    const k = this.key(userId, revision);
    const entry: CachedUserVocabulary = {
      userId,
      revision,
      knownIds,
      ignoredIds,
      knownSet: new Set(knownIds),
      ignoredSet: new Set(ignoredIds),
      packedKnown: packWordIdSet(knownIds),
      packedIgnored: packWordIdSet(ignoredIds),
    };
    this.map.set(k, entry);
    if (this.map.size > MAX_CACHED_PROFILES) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    return entry;
  }

  evictUser(userId: number): void {
    const prefix = `${userId}:`;
    for (const existingKey of this.map.keys()) {
      if (existingKey.startsWith(prefix)) {
        this.map.delete(existingKey);
      }
    }
  }

  clear(): void {
    this.map.clear();
  }
}

export const vocabularyProfileCache = new VocabularyProfileCache();
