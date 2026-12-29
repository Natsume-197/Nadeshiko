import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AddonState, AnkiHold, AnkiLinks } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { AppDataSource } from '@config/database';
import { ADMIN_OVERVIEW_CACHE } from '@app/controllers/adminDashboardController';
import { type User, UserRoleType } from '@app/models/User';
import { Cache } from '@lib/cache';
import { seedCoreFixtures } from '../fixtures/core';
import {
  type Anki,
  answer,
  app,
  claim,
  done,
  linkAnki,
  review,
  session,
  site,
  sql,
  sync,
  view,
  views,
  who,
} from '../helpers/ankiDeck';
import { request } from '../helpers/http';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';
import { lookupOf, manyWords } from '../services/study/import/files';

vi.mock('@app/services/search/segmentDocument/wordAttributionLookup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/search/segmentDocument/wordAttributionLookup')>()),
  loadWordAttributionLookup: async () => lookupOf(manyWords(1)),
}));

setupTestSuite();
useRawQueriesAgainstTestDb();

let reader: User;
let admin: User;
let anki: Anki;

/** As whoever it is, for one request. */
async function as<T>(user: User, act: () => Promise<T>): Promise<T> {
  const before = who.signedIn;
  who.signedIn = user;
  try {
    return await act();
  } finally {
    who.signedIn = before;
  }
}
const look = () => as(admin, async () => (await request(app).get('/v1/admin/anki')).body as AnkiHold);
const put = (body: object) => request(app).put('/v1/admin/anki').send(body);
const hold = (onHold: boolean) => as(admin, async () => (await put({ onHold })).body as AnkiHold);

const NOTE = { deck: 'Mining', model: 'Basic', fields: { Front: '猫' }, tags: [], media: [], word: '猫' };
async function sendNote(): Promise<string> {
  const id = randomUUID();
  const { status } = await request(app).post('/v1/user/anki/notes').send({ reader: reader.id, id, note: NOTE });
  expect(status).toBe(204);
  return id;
}
const notes = async () => (await anki.post('/notes/claim')).body.notes.map(({ id }: { id: string }) => id) as string[];
const told = async () => (await anki.get('/state')).body as AddonState;
const links = async () => (await request(app).get('/v1/user/anki')).body as AnkiLinks;

beforeEach(async () => {
  vi.spyOn(AppDataSource, 'transaction').mockImplementation(((run: Parameters<typeof TestDataSource.transaction>[0]) =>
    TestDataSource.transaction(run as never)) as never);
  const { users } = await seedCoreFixtures();
  [admin, reader] = [users.kevin, users.david];
  await sql(`UPDATE "User" SET role = $2 WHERE id = $1`, [admin.id, UserRoleType.ADMIN]);
  await sql(`UPDATE "User" SET role = $2 WHERE id = $1`, [reader.id, UserRoleType.USER]);
  Object.assign(admin, { role: UserRoleType.ADMIN });
  Object.assign(reader, { role: UserRoleType.USER });
  Object.assign(who, { signedIn: reader, others: [reader], impersonatedBy: undefined });
  anki = await linkAnki(reader);
  await site.put({ reader: reader.id, name: 'Mining' });
  await sync(anki);
});

describe('what goes into Anki, once an administrator stops it', () => {
  it('waits here, whatever the add-on asks, and goes in once when they let it', async () => {
    const [first, second] = [await answer(1, 3), await answer(3, 1)];
    await review(first);
    const note = await sendNote();
    await hold(true);
    // They go on reviewing, and it is all kept.
    expect(await review(second)).toMatchObject([{ status: 'saved' }]);
    expect((await session()).cards.map(({ id }) => id)).toEqual([2, 3]);
    expect(await told()).toMatchObject({ onHold: true, waiting: 1, decks: [{ answers: 2, status: 'ready' }] });
    for (const all of [false, true]) {
      expect((await anki.post('/deck/answers/claim', { all })).body).toEqual({ answers: [], wait: null });
    }
    expect(await notes()).toEqual([]);
    expect(await view()).toMatchObject({ waiting: 2, onHold: true });
    expect(await links()).toMatchObject({ onHold: true, notes: [{ id: note }] });

    await hold(false);
    expect(await told()).toMatchObject({ onHold: false, waiting: 1, decks: [{ answers: 2 }] });
    expect((await claim(anki)).map(({ id }) => id)).toEqual([first.clientId, second.clientId]);
    expect([await claim(anki), await notes(), await notes()]).toEqual([[], [note], []]);
    expect(await view()).toMatchObject({ waiting: 2, onHold: false });
    expect((await links()).onHold).toBe(false);
  });

  it('is not what an Anki was already writing: the site hears what became of it', async () => {
    const [first, note] = [await answer(1, 3), await sendNote()];
    await review(first);
    expect([await claim(anki), await notes()]).toMatchObject([[{ id: first.clientId }], [note]]);
    await hold(true);
    expect((await done(anki, [{ id: first.clientId, row: 111 }])).status).toBe(204);
    expect((await anki.post('/notes/done', { results: [{ id: note, noteId: 5 }] })).status).toBe(204);
    expect([(await view()).waiting, (await links()).notes]).toEqual([0, []]);
  });

  it('can still be taken back here', async () => {
    const first = await answer(1, 3);
    await review(first);
    await hold(true);
    await claim(anki);
    expect((await site.post('undo', { clientId: first.clientId })).body).toMatchObject({ undone: { card: 1 } });
    await hold(false);
    expect(await claim(anki)).toEqual([]);
  });

  it('includes FSRS, which a deck that has just been chosen would turn on', async () => {
    await site.put({ reader: reader.id, name: 'Core' });
    expect((await anki.decks())[1]).toMatchObject({ status: 'asked', turnOnFsrs: true });
    await hold(true);
    expect((await anki.decks())[1]).toMatchObject({ status: 'asked', turnOnFsrs: false });
    // Its cards come all the same.
    expect((await sync(anki, { name: 'Core', ankiId: 55, days: [[21, 22]] })).status).toBe(204);
    expect((await views())[1]).toMatchObject({ status: 'ready', counts: { due: 2 } });
  });

  it('includes the scenes that the reader changes there, also in a window that was open', async () => {
    const swap = (action: string, id: string) => anki.post('/swaps', { action, id });
    const [before, after] = [randomUUID(), randomUUID()];
    expect((await swap('reserve', before)).body).toMatchObject({ allowed: true });
    await hold(true);
    expect((await anki.post('/scenes', { word: '猫' })).body).toEqual({ scenes: [], why: 'hold' });
    expect((await swap('reserve', after)).status).toBe(403);
    expect((await swap('confirm', before)).status).toBe(200);
    await hold(false);
    expect((await anki.post('/scenes', { word: 'ない' })).body).toEqual({ scenes: [], why: 'unknown' });
    expect((await swap('reserve', after)).body).toMatchObject({ allowed: true });
  });
});

describe('the switch', () => {
  it('says how it is, what waits and when something last went in', async () => {
    const nothing = { onHold: false, since: null, by: null, answers: 0, notes: 0, readers: 0, lastAt: null };
    expect(await look()).toEqual(nothing);
    const [first, second] = [await answer(1, 3), await answer(3, 3)];
    await review(first, second);
    await sendNote();
    expect(await look()).toEqual({ ...nothing, answers: 2, notes: 1, readers: 1 });

    await claim(anki);
    await done(anki, [{ id: first.clientId, row: 111 }]);
    const stopped = await hold(true);
    expect(stopped).toMatchObject({ onHold: true, by: admin.username, answers: 1, notes: 1, readers: 1 });
    for (const at of [stopped.since, stopped.lastAt]) expect(Math.abs(Date.now() - Number(at))).toBeLessThan(5_000);
    expect(await look()).toEqual(stopped);
  });

  it('is only for administrators', async () => {
    for (const attempt of [request(app).get('/v1/admin/anki'), put({ onHold: true })]) {
      expect((await attempt).status).toBe(403);
    }
    expect((await look()).onHold).toBe(false);
    await as(admin, async () => {
      for (const body of [{}, { onHold: 'yes' }, { onHold: null }]) expect((await put(body)).status).toBe(400);
    });
    expect((await look()).onHold).toBe(false);
  });

  it('is of whoever moved it first, and each change is in the history of the administrators', async () => {
    const other = { ...admin, id: reader.id, role: UserRoleType.ADMIN } as User;
    const { since } = await hold(true);
    expect(await as(other, async () => (await put({ onHold: true })).body)).toMatchObject({
      since,
      by: admin.username,
    });
    await as(other, () => put({ onHold: false }));
    await hold(false);
    const lines = await sql('SELECT action, actor_id AS who FROM "AdminAuditLog" ORDER BY id');
    expect(lines).toEqual([
      { action: 'anki.stopped', who: admin.id },
      { action: 'anki.resumed', who: reader.id },
    ]);
  });

  it('shows at once in the summary of the administration, which is kept for a while', async () => {
    for (const onHold of [true, false]) {
      Cache.set(ADMIN_OVERVIEW_CACHE, 'summary', { from: 'before' }, 30_000);
      await hold(onHold);
      expect(Cache.get(ADMIN_OVERVIEW_CACHE, 'summary')).toBeNull();
    }
  });

  it('goes on when the account of who stopped it is deleted', async () => {
    await hold(true);
    await sql('UPDATE "AnkiHold" SET admin_id = NULL');
    expect(await look()).toMatchObject({ onHold: true, by: null });
  });
});
