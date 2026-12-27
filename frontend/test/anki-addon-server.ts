import type { AnkiLink, AnkiLinks, AnkiWords } from '@brigadasos/nadeshiko-shared/ankiAddon';
import type { AnkiOwnState } from '@brigadasos/nadeshiko-shared/ankiOwn';
import type { Answer } from './fetch-from';
import { settings } from './study-fixtures';

/** An Anki as the server knows it once it is linked and has told what it has. */
export const ankiLink = (over: Partial<AnkiLink> = {}): AnkiLink => ({
  id: '1',
  about: { anki: '26.11', addon: '1.0.0', system: 'Linux' },
  collection: {
    decks: ['Default', 'Mining', 'Mining::Old', 'Core'],
    noteTypes: [
      { name: 'Basic', fields: ['Front', 'Back'] },
      { name: 'Lapis', fields: ['Expression', 'ExpressionReading', 'Sentence'] },
    ],
  },
  history: null,
  createdAt: Date.UTC(2026, 11, 1),
  seenAt: Date.UTC(2026, 11, 20),
  wordsAt: null,
  notesAt: null,
  ...over,
});

/** The reader's side of `/v1/user/anki`, in memory. `answer` says nothing of any other address. */
export function ankiAddonServer(links: AnkiLink[] = [], notes: AnkiLinks['notes'] = []) {
  const server = {
    links,
    notes,
    onHold: false,
    own: { on: false, there: 0, waiting: 0, lacking: 0 } as AnkiOwnState,
    /** Pages of the cards without a note. */
    ownPages: [] as object[],
    words: null as AnkiWords | null,
    seen: [] as Array<{ method: string; path: string; body?: unknown }>,
    fails: (_method: string, _path: string): number | undefined => undefined,
    answer(method: string, address: string, body?: unknown): Answer | null {
      const path = /\/v1\/user\/anki(?:\/(.*))?$/.exec(address)?.[1] ?? '';
      if (!address.includes('/v1/user/anki')) return null;
      server.seen.push({ method, path, ...(body === undefined ? {} : { body }) });
      const failure = server.fails(method, path);
      if (failure) return { status: failure };
      const [what, id] = path.split('/');
      const one = (rows: Array<{ id: string }>) => rows.some((row) => row.id === id);
      if (what === 'own') {
        if (id === 'cards')
          return { status: 200, body: server.ownPages.shift() ?? { cards: [], next: null, settings: settings() } };
        if (id === 'notes') {
          const { length } = (body as { notes: unknown[] }).notes;
          const { lacking, waiting } = server.own;
          server.own = { ...server.own, lacking: lacking - length, waiting: waiting + length };
        } else if (method === 'PUT') server.own = { ...server.own, on: (body as { on: boolean }).on };
        return { status: 200, body: { ...server.own } };
      }
      if (!what) {
        const { links: theirs, notes: waiting, onHold } = server;
        return { status: 200, body: structuredClone({ links: theirs, notes: waiting, onHold }) };
      }
      if (what === 'notes' && method === 'DELETE') {
        if (!one(server.notes)) return { status: 404 };
        server.notes = server.notes.filter((note) => note.id !== id);
      } else if (what === 'links') {
        if (!one(server.links)) return { status: 404 };
        server.links = server.links.filter((link) => link.id !== id);
      } else if (server.links.length === 0) return { status: 404 };
      else if (what === 'words') server.words = body as AnkiWords;
      else if (what === 'history') {
        const { reader: _, ...wish } = (body ?? {}) as { reader: number } & NonNullable<AnkiLink['history']>;
        server.links = server.links.map((link) => ({
          ...link,
          history: method === 'PUT' ? { ...wish, import: null } : null,
        }));
      } else if (what === 'notes') {
        const { id: sent, note } = body as { id: string; note: { word?: string } };
        server.notes = [{ id: sent, word: note.word ?? null, error: null, at: Date.now() }, ...server.notes];
      }
      return { status: 204 };
    },
  };
  return server;
}
