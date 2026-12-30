import type { ImportedCard, ImportFound, ImportStart, StudyImport } from '@brigadasos/nadeshiko-shared/studyImport';
import { type Answer, fetchFrom } from './fetch-from';

/** The server side of an import, in memory and with its rules. Every word is found, but for the ones it is told. */
export function importServer({
  unknown = [] as string[],
  /** Times an import is asked for before the server has finished with it. */
  polls = 1,
  due = 3,
  /** What it says of the cards, when their words are here already. */
  found = {} as Partial<ImportFound>,
} = {}) {
  let imports: Array<StudyImport & { rows: Map<number, ImportedCard>; left: number }> = [];
  let last = 0;

  const look = (rows: ReadonlyMap<number, ImportedCard>): ImportFound => {
    const cards = [...rows.values()].filter(({ word }) => !unknown.includes(word));
    const studied = cards.filter(({ state }) => state !== 'known' && state !== 'ignored');
    const pictures = studied.flatMap(({ own }) => (own?.picture ? [own.picture] : []));
    const sounds = studied.flatMap(({ own }) => [own?.sound, own?.wordSound].filter((file) => file !== undefined));
    return {
      words: studied.length,
      merged: 0,
      reviews: studied.reduce((sum, { reviews = [] }) => sum + reviews.length, 0),
      vocabulary: cards.length - studied.length,
      paused: studied.filter(({ paused }) => paused).length,
      due: Math.min(due, studied.length),
      unknown: rows.size - cards.length,
      ambiguous: 0,
      examples: unknown.map((word) => ({ word, reading: null, why: 'unknown' })),
      pictures: pictures.length,
      sounds: sounds.length,
      bytes: [...pictures, ...sounds].reduce((sum, [, bytes]) => sum + bytes, 0),
      ...found,
    };
  };
  const view = ({ rows, left: _left, ...one }: (typeof imports)[number]): { import: StudyImport } => ({
    import: { ...one, received: rows.size },
  });
  const refuse = (status: number) => ({ status, body: { code: 'REFUSED', status } });
  const ok = (body: unknown, status = 200) => ({ status, body });

  function answer(method: string, path: string, body?: unknown): Answer {
    const failure = server.fails(method, path);
    if (failure) return refuse(failure);
    const [, id, step] = /\/imports(?:\/(\w+))?(?:\/(\w+))?$/.exec(path) ?? [];
    if (!id) {
      if (method === 'GET')
        return ok({ imports: imports.filter(({ status }) => status !== 'undone').map((one) => view(one).import) });
      if (imports.some(({ status }) => status === 'applying')) return refuse(409);
      imports = imports.filter(({ status }) => status === 'done' || status === 'undone');
      const { source, cards, settings = null } = body as ImportStart;
      const createdAt = Date.now();
      const one = {
        id: String(++last),
        source,
        status: 'receiving' as const,
        createdAt,
        cards,
        received: 0,
        kept: null,
      };
      imports.unshift({ ...one, progress: 0, found: null, settings, error: null, rows: new Map(), left: 0 });
      return ok(view(imports[0] as (typeof imports)[number]), 201);
    }
    const one = imports.find((each) => each.id === id);
    if (!one) return refuse(404);
    if (method === 'DELETE') {
      imports = imports.filter((each) => each !== one);
      return { status: 204 };
    }
    if (step === 'cards') {
      const { from, cards } = body as { from: number; cards: ImportedCard[] };
      if (one.status !== 'receiving' || from + cards.length > one.cards) return refuse(400);
      for (const [index, card] of cards.entries()) one.rows.set(from + index, card);
    } else if (step === 'check') {
      if (one.rows.size < one.cards) return refuse(400);
      Object.assign(one, { status: 'checking', progress: 0, left: polls });
    } else if (step === 'apply') {
      Object.assign(one, { status: 'applying', progress: 0, left: polls });
    } else if (step === 'undo') {
      one.status = 'undone';
    } else if (one.status === 'checking' || one.status === 'applying') {
      one.left -= 1;
      one.progress = 1 - Math.max(0, one.left) / polls;
      if (one.left <= 0)
        Object.assign(one, one.status === 'checking' ? { status: 'ready', found: look(one.rows) } : { status: 'done' });
    }
    return ok(view(one), step === 'check' || step === 'apply' ? 202 : 200);
  }

  const server = {
    answer,
    /** To replace: the status a request fails with, if it has to. */
    fails: (_method: string, _path: string): number | undefined => undefined,
    /** The imports as they are, to look at them or to change one. */
    all: () => imports,
  };
  return Object.assign(server, { fetch: fetchFrom(server) });
}
