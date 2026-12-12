/**
 * Browser-local 7-day Undo log for Leech Rescue Anki note edits (`updateNoteFields`).
 * Persists previous field values, `leech` tag state, and suspended card IDs in IndexedDB
 * (with an in-memory fallback when IndexedDB is unavailable) at zero server cost.
 */

export interface LeechUndoRecord {
  noteId: number;
  wordId: number;
  headword: string;
  previousFields: Record<string, string>;
  removedLeechTag: boolean;
  unsuspendedCardIds: number[];
  segmentPublicId: string;
  updatedAt: number;
}

const DB_NAME = 'nadeshiko-mining-undo';
const STORE_NAME = 'leech_updates';
const DB_VERSION = 1;
export const LEECH_UNDO_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const memoryFallback = new Map<number, LeechUndoRecord>();

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'noteId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

function isExpired(record: LeechUndoRecord, now: number): boolean {
  return now - record.updatedAt > LEECH_UNDO_TTL_MS;
}

export async function saveLeechUndo(record: LeechUndoRecord): Promise<void> {
  memoryFallback.set(record.noteId, record);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save undo snapshot'));
    });
    db.close();
  } catch {
    // Keep the in-memory copy when IndexedDB is restricted (e.g. private browsing).
  }
}

export async function listLeechUndos(now = Date.now()): Promise<LeechUndoRecord[]> {
  if (!hasIndexedDb()) {
    const valid: LeechUndoRecord[] = [];
    for (const [id, rec] of memoryFallback.entries()) {
      if (isExpired(rec, now)) memoryFallback.delete(id);
      else valid.push(rec);
    }
    return valid.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  try {
    const db = await openDb();
    const all = await new Promise<LeechUndoRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as LeechUndoRecord[]) ?? []);
      req.onerror = () => reject(req.error ?? new Error('Failed to list undo snapshots'));
    });

    const valid: LeechUndoRecord[] = [];
    const expiredIds: number[] = [];
    for (const rec of all) {
      if (isExpired(rec, now)) expiredIds.push(rec.noteId);
      else valid.push(rec);
    }

    if (expiredIds.length > 0) {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const id of expiredIds) store.delete(id);
    }

    db.close();
    return valid.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [...memoryFallback.values()].filter((r) => !isExpired(r, now)).sort((a, b) => b.updatedAt - a.updatedAt);
  }
}

export async function deleteLeechUndo(noteId: number): Promise<void> {
  memoryFallback.delete(noteId);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(noteId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete undo snapshot'));
    });
    db.close();
  } catch {
    // Non-fatal.
  }
}

export function clearMemoryLeechUndos(): void {
  memoryFallback.clear();
}

// Keep only note IDs and timestamps beyond the seven-day undo window.
export function rescueDates(key: string, change?: { noteId: number; updatedAt: number | null }, now = Date.now()) {
  const result: Record<number, number> = {};
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? '{}');
    for (const [id, date] of Object.entries(stored)) {
      if (Number.isSafeInteger(+id) && +id > 0 && typeof date === 'number' && date <= now && now - date < 30 * 86400000)
        result[+id] = date;
    }
  } catch {
    /* Corrupt or unavailable storage. */
  }
  if (change) {
    if (change.updatedAt === null) delete result[change.noteId];
    else result[change.noteId] = change.updatedAt;
  }
  try {
    if (Object.keys(result).length) localStorage.setItem(key, JSON.stringify(result));
    else localStorage.removeItem(key);
  } catch {
    /* Undo is still available independently. */
  }
  return result;
}
