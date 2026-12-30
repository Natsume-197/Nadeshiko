import type { Request, Response } from 'express';
import {
  isStudyRating,
  parseStudyCardKey,
  REVIEW_BATCH_SIZE,
  SESSION_BATCH_SIZE,
  studyCardKey,
} from '@brigadasos/nadeshiko-shared/study';
import {
  CARDS_PER_REQUEST,
  CARD_ACTIONS,
  type CardAction,
  DECK_NAME_LENGTH,
  MORE_WORDS,
  STUDY_SESSION_MAX_HELD,
} from '@brigadasos/nadeshiko-shared/studyApi';
import { AppDataSource } from '@config/database';
import { InvalidRequestError, NotFoundError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import { readBoundedInt } from '@app/controllers/readRequestInt';
import {
  assertReader,
  bodyOf,
  isPublicId,
  isUuid,
  localeOf,
  readId,
  readKeys,
  settingsFor,
  textOf,
  UNWRITABLE,
  type Body,
} from '@app/controllers/studyRequest';
import { actOnCards, changeDeck, changeByEar, editCard, moveCard, type CardEdit } from '@app/services/study/actions';
import { addCards, keyOfRow, loadCardsByKey, resolveReadings, STUDY_ORIGINS } from '@app/services/study/cards';
import type { GivenBy, NewCard, StudyOrigin } from '@app/services/study/cards';
import { changeStudy } from '@app/services/study/db';
import { deckForSaved } from '@app/services/study/deckChanges';
import { assertDeck } from '@app/services/study/decks';
import { countStudyCards, exportStudyDecks, exportStudyPage } from '@app/services/study/export';
import { studyGlance } from '@app/services/study/glance';
import { nextHeardCards } from '@app/services/study/heard';
import { writingSceneParts } from '@app/services/study/kanji';
import { practiseByEar } from '@app/services/study/listening';
import { askForMoreWords } from '@app/services/study/moreWords';
import { settleReminder } from '@app/services/study/reminders';
import { saveReviews, undoReview, undoReviews, type IncomingReview } from '@app/services/study/reviews';
import { pickScenes, segmentIdsOf } from '@app/services/study/scenes';
import { sentenceWords } from '@app/services/study/sentenceWords';
import { nextStudyCards, sampleStudyCard, sceneReader, scenesForEar, vocabularyOf } from '@app/services/study/session';
import {
  loadStudySettings,
  readSettingsPatch,
  rulesOf,
  todayOf,
  updateStudySettings,
  sessionFrame,
} from '@app/services/study/settings';
import { countedAs, spokenWord } from '@app/services/study/spokenWords';
import { studySummary } from '@app/services/study/summary';
import { syncStudyVocabulary } from '@app/services/study/vocabulary';
import { endCatchUp } from '@app/services/study/workload';
import { takeBackMarks } from '@app/services/vocabulary/repository';
import { VOCAB_STATE, VOCAB_STATE_TO_NAME } from '@app/services/vocabulary/types';
import { requestStudyVocabulary } from '@app/workers/studyVocabularyQueue';
import { recordOf } from '@brigadasos/nadeshiko-shared/records';

/** Studying words here (task 73). Session-only routes under `/v1/user/study`, for the site; not part of the API. */

/** Our ids of these scenes, without what is no id. */
const segmentIds = (publicIds: ReadonlyArray<string | null | undefined>) =>
  segmentIdsOf(AppDataSource, publicIds.filter(isPublicId));

export async function getStudy(req: Request, res: Response): Promise<void> {
  const user = assertUser(req);
  const settings = await endCatchUp(AppDataSource, user.id, await settingsFor(user.id, req.query.timeZone));
  res.json({ settings, summary: await studySummary(AppDataSource, user, settings) });
}

/** What waits today, for the header and the home page. */
export async function getStudyWaiting(req: Request, res: Response): Promise<void> {
  const user = assertUser(req);
  const waiting = await studyGlance(AppDataSource, user, await settingsFor(user.id, req.query.timeZone));
  res.json({ waiting });
}

/** The deck of the reader that a body names, or null when it names none. */
async function deckOf(userId: number, raw: unknown): Promise<number | null> {
  if (raw === undefined || raw === null) return null;
  const id = readId(raw);
  if (!id) throw new InvalidRequestError('Invalid deck');
  await assertDeck(AppDataSource, userId, id);
  return id;
}

/** What was giving a word, for a card that is made with what the reader does to it. */
const givenBy = ({ deck, source }: Body): GivenBy => ({ deckId: readId(deck), sourceId: readId(source) });

/** The decks of the cards that a page is holding, each at the place of its card. */
const readHeldDecks = (raw: unknown, have: readonly string[]): Array<number | null> =>
  Array.isArray(raw) && raw.length === have.length ? raw.map(readId) : [];

export async function startStudySession(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const body = bodyOf(req);
  const have = readKeys(body.have ?? [], STUDY_SESSION_MAX_HELD);
  const inDecks = readHeldDecks(body.decks, have);
  const limit = readBoundedInt(body.limit, { fallback: SESSION_BATCH_SIZE, min: 1, max: 30 });
  if (limit === null) throw new InvalidRequestError('limit must be a whole number');
  let settings = await endCatchUp(AppDataSource, user.id, await settingsFor(user.id, body.timeZone));
  if (body.heard !== undefined) {
    const source = readId(body.heard);
    if (!source) throw new InvalidRequestError('Invalid study source');
    const next = await nextHeardCards(AppDataSource, user, settings, {
      source,
      have,
      limit,
      locale: localeOf(body.locale),
    });
    res.json({ ...next, ...sessionFrame(settings) });
    return;
  }
  // The day they asked for the reviews of tomorrow on: a page left open overnight does not bring another day forward.
  const ahead = body.ahead === todayOf(settings);
  const next = await nextStudyCards(AppDataSource, user, settings, {
    have,
    inDecks,
    limit,
    locale: localeOf(body.locale),
    ahead,
    deck: await deckOf(user.id, body.deck),
  });
  // Whoever began with a Study button never saw the form that saves their clock, and answers go by the saved one.
  if (!settings.started && next.cards.length > 0) {
    settings = await updateStudySettings(AppDataSource, user.id, { timeZone: settings.timeZone });
  }
  res.json({ ...next, ...sessionFrame(settings) });
}

/** One of the reader's cards, to see how a design looks on it. */
export async function getStudySample(req: Request, res: Response): Promise<void> {
  res.json({ card: await sampleStudyCard(AppDataSource, assertUser(req), localeOf(req.query.locale)) });
}

function readReview(raw: unknown): Omit<IncomingReview, 'segmentId'> & { segment: string | null } {
  const { clientId, key, rating, reviewedAt, durationMs, segment, ...by } = recordOf(raw);
  if (
    !isUuid(clientId) ||
    typeof key !== 'string' ||
    !parseStudyCardKey(key) ||
    !isStudyRating(rating) ||
    typeof reviewedAt !== 'number' ||
    !Number.isFinite(reviewedAt) ||
    reviewedAt < Date.UTC(2020, 0) ||
    (segment !== undefined && segment !== null && !isPublicId(segment))
  ) {
    throw new InvalidRequestError('Invalid review');
  }
  return {
    clientId: clientId.toLowerCase(),
    key,
    rating,
    reviewedAt: Math.round(reviewedAt),
    durationMs: typeof durationMs === 'number' && Number.isFinite(durationMs) ? durationMs : 0,
    segment: segment ?? null,
    ...givenBy(by),
  };
}

export async function saveStudyReviews(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const { reviews } = bodyOf(req);
  if (!Array.isArray(reviews) || reviews.length === 0 || reviews.length > REVIEW_BATCH_SIZE) {
    throw new InvalidRequestError(`Expected 1 to ${REVIEW_BATCH_SIZE} reviews`);
  }
  const read = reviews.map(readReview);
  const segments = await segmentIds(read.map((review) => review.segment));
  const { results, vocabularyChanged } = await saveReviews(
    AppDataSource,
    user.id,
    read.map(({ segment, ...review }) => ({ ...review, segmentId: segments.get(segment ?? '') ?? null })),
  );
  if (vocabularyChanged) await requestStudyVocabulary(user.id);
  res.json({ results });
}

export async function undoStudyReview(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const { clientId, clientIds } = bodyOf(req);
  if (clientIds !== undefined) {
    if (!Array.isArray(clientIds) || clientIds.length > CARDS_PER_REQUEST || !clientIds.every(isUuid)) {
      throw new InvalidRequestError(`Expected up to ${CARDS_PER_REQUEST} review ids`);
    }
    const all = await undoReviews(AppDataSource, user.id, clientIds);
    if (all.length > 0) await requestStudyVocabulary(user.id);
    res.json({ undone: all });
    return;
  }
  if (!isUuid(clientId)) throw new InvalidRequestError('Invalid review id');
  const undone = await undoReview(AppDataSource, user.id, clientId.toLowerCase());
  if (undone) await requestStudyVocabulary(user.id);
  res.json({ undone });
}

/** The end of a session: the vocabulary catches up with it, and the page gets what comes next. */
export async function finishStudySession(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  await syncStudyVocabulary(AppDataSource, user.id);
  const settings = await settingsFor(user.id, bodyOf(req).timeZone);
  const summary = await studySummary(AppDataSource, user, settings);
  if (summary.today.answers > 0) await settleReminder(AppDataSource, user.id);
  res.json({ summary });
}

export async function patchStudySettings(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const { reader: _, ...change } = bodyOf(req);
  const patch = readSettingsPatch(change);
  if (!patch) throw new InvalidRequestError('Invalid study settings');
  res.json({ settings: await updateStudySettings(AppDataSource, user.id, patch) });
}

/** More new words for today, for who is done and wants to go on. */
export async function askForMoreStudyWords(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const body = bodyOf(req);
  const count = MORE_WORDS.find((one) => one === body.count);
  if (!count) throw new InvalidRequestError(`count must be one of ${MORE_WORDS.join(', ')}`);
  const settings = await settingsFor(user.id, body.timeZone);
  res.json({ settings: await askForMoreWords(AppDataSource, user, settings, count) });
}

/** A dictionary word as the site names it, under the id its card has. */
function readWord(raw: unknown): { asked: number; wordId: number; reading: string | null } {
  const { wordId, reading } = (typeof raw === 'object' && raw !== null ? raw : {}) as Body;
  const asked = readId(wordId);
  if (!asked || (reading != null && (typeof reading !== 'string' || reading.length > 80))) {
    throw new InvalidRequestError('Invalid word');
  }
  const spoken = spokenWord(asked);
  // The reading shown beside a word we count under another one is not the word's own.
  return { asked, wordId: spoken, reading: spoken === asked ? ((reading as string | undefined) ?? null) : null };
}

/** Saves words to study, with the scene they were found in when there is one, in the deck that is asked for or the one they
 * go to by themselves, which may have to be made with `name`. `paused` are the cards that were resting and come back with
 * it, and `marks` what the reader had said of the words, which no longer holds. */
export async function addStudyCards(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const { words, from, deck: rawDeck, name } = bodyOf(req);
  const asked = rawDeck == null ? null : readId(rawDeck);
  if (rawDeck != null && !asked) throw new InvalidRequestError('Invalid deck');
  if (!Array.isArray(words) || words.length === 0 || words.length > CARDS_PER_REQUEST) {
    throw new InvalidRequestError(`Expected 1 to ${CARDS_PER_REQUEST} words`);
  }
  const origin = STUDY_ORIGINS.find((name) => name === from) as StudyOrigin | undefined;
  if (!origin) throw new InvalidRequestError('Unknown origin');
  const read = words.map((raw: unknown) => {
    const word = readWord(raw);
    const { segment } = raw as Body;
    if (segment != null && !isPublicId(segment)) throw new InvalidRequestError('Invalid word');
    return { ...word, segment: segment ?? null };
  });
  const [readings, segments] = await Promise.all([
    resolveReadings(AppDataSource, read),
    segmentIds(read.map((word) => word.segment)),
  ]);
  const cards = read.flatMap((word, i): Array<NewCard & { asked: number }> => {
    const reading = readings[i];
    const segmentId = segments.get(word.segment ?? '') ?? null;
    return reading ? [{ wordId: word.wordId, reading, origin, segmentId, asked: word.asked }] : [];
  });
  if (cards.length === 0) throw new NotFoundError('Word not found');
  const keys = cards.map((card) => studyCardKey(card.wordId, card.reading));
  const { added, paused, deck } = await changeStudy(AppDataSource, user.id, async (db) => {
    const before = [...(await loadCardsByKey(db, user.id, keys)).values()];
    const resting = before.filter((row) => row.suspended_at !== null && row.removed_at === null);
    await changeByEar(
      db,
      user.id,
      'restore',
      before.map((row) => row.id),
    );
    const deck = await deckForSaved(db, user.id, asked, textOf(name, DECK_NAME_LENGTH) ?? 'My words');
    const inDeck = cards.map((card) => ({ ...card, deckId: deck.id }));
    return {
      added: await addCards(db, user.id, inDeck, { moves: asked !== null }),
      paused: resting.map(keyOfRow),
      deck,
    };
  });
  // A word that is studied is not one they know, or do not want.
  const marks = await takeBackMarks(
    AppDataSource,
    user.id,
    cards.flatMap((card) => countedAs(card.wordId)),
    [VOCAB_STATE.KNOWN, VOCAB_STATE.IGNORED],
  );
  if (marks.length === 0) await syncStudyVocabulary(AppDataSource, user.id);
  const isNew = new Map(added.map((card) => [card.key, card.added]));
  res.status(201).json({
    cards: cards.map((card) => {
      const key = studyCardKey(card.wordId, card.reading);
      return { wordId: card.asked, key, added: isNew.get(key) ?? false };
    }),
    paused,
    deck,
    marks: marks.map(({ wordId, state }) => ({ wordId, state: VOCAB_STATE_TO_NAME[state] })),
  });
}

export async function actOnStudyCards(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const body = bodyOf(req);
  const action = CARD_ACTIONS.find((name) => name === body.action) as CardAction | undefined;
  if (!action) throw new InvalidRequestError('Unknown action');
  const result = await actOnCards(AppDataSource, user.id, action, readKeys(body.keys, CARDS_PER_REQUEST), {
    existing: body.existing === true,
    ...givenBy(body),
  });
  if (action !== 'known' && action !== 'ignore' && action !== 'unmark')
    await syncStudyVocabulary(AppDataSource, user.id);
  res.json(result);
}

/** Puts cards in another deck. */
export async function changeStudyDeck(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const { keys, deck } = bodyOf(req);
  const id = readId(deck);
  if (!id) throw new InvalidRequestError('Invalid deck');
  res.json(await changeDeck(AppDataSource, user.id, readKeys(keys, CARDS_PER_REQUEST), id));
}

/** A card by ear for a word the reader studies. Without a scene that is clear enough there is none to make. */
export async function practiseStudyCardByEar(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const { key } = bodyOf(req);
  const word = parseStudyCardKey(key);
  if (typeof key !== 'string' || !word || word.wordId < 0) throw new InvalidRequestError('Invalid card');
  const scenes = await scenesForEar(AppDataSource, await sceneReader(AppDataSource, user), [word]);
  if (!scenes.has(word.wordId)) {
    res.json({ key: null, added: false });
    return;
  }
  res.json(await changeStudy(AppDataSource, user.id, (db) => practiseByEar(db, user.id, key)));
}

/** Text a reader typed or pasted, without the invisible characters that Postgres or Anki would refuse later. */
const cleanText = (text: string | null): string | null => text?.replace(UNWRITABLE, '').trim() || null;

export async function editStudyCard(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const { key, meaning, note, segment, pinned, own, word, existing, ...by } = bodyOf(req);
  const isText = (value: unknown, max: number) =>
    value === undefined || value === null || (typeof value === 'string' && value.length <= max);
  if (
    typeof key !== 'string' ||
    !parseStudyCardKey(key) ||
    !isText(meaning, 500) ||
    !isText(note, 1000) ||
    (segment != null && !isPublicId(segment)) ||
    (pinned !== undefined && typeof pinned !== 'boolean') ||
    (own !== undefined && typeof own !== 'boolean')
  ) {
    throw new InvalidRequestError('Invalid card');
  }
  if (word !== undefined) {
    const moved = await moveCard(AppDataSource, user.id, key, readWord(word));
    await syncStudyVocabulary(AppDataSource, user.id);
    res.json({ key: moved });
    return;
  }
  const edit: CardEdit = {
    ...(meaning === undefined ? {} : { meaning: cleanText(meaning as string | null) }),
    ...(note === undefined ? {} : { note: cleanText(note as string | null) }),
    ...(pinned === undefined ? {} : { pinned }),
    ...(own === undefined ? {} : { own }),
  };
  if (typeof segment === 'string') {
    const id = (await segmentIds([segment])).get(segment);
    if (!id) throw new NotFoundError('Scene not found');
    edit.segmentId = id;
  }
  const saved = await editCard(AppDataSource, user.id, key, edit, {
    existing: existing === true,
    ...givenBy(by),
  });
  if (!saved) throw new NotFoundError('Card not found');
  res.status(204).end();
}

/** Other scenes for a card on screen, without the ones already shown. */
export async function getStudyScenes(req: Request, res: Response): Promise<void> {
  const user = assertUser(req);
  const { key, exclude, seed, deck } = bodyOf(req);
  const card = parseStudyCardKey(key);
  if (!card || !Array.isArray(exclude) || exclude.length > 100 || !exclude.every(isPublicId)) {
    throw new InvalidRequestError('Expected a card and the scenes already shown');
  }
  const shown = new Set(exclude as string[]);
  const recent = [...(await segmentIds(exclude as string[])).values()];
  const reader = await sceneReader(AppDataSource, user);
  const wanted = reader.by.settingsOf(readId(deck)).options.scenes;
  const scenes = await pickScenes(
    AppDataSource,
    [
      {
        key: key as string,
        wordId: card.wordId,
        recent,
        seed: readBoundedInt(seed, { fallback: 1, min: 0, max: 2_000_000_000 }) ?? 1,
        count: 6,
      },
    ],
    {
      ...reader,
      personalized: reader.personalized && wanted !== 'new',
      own: wanted === 'mine' ? reader.inDecks : undefined,
    },
  );
  const found = (scenes.get(key as string) ?? []).filter((scene) => !shown.has(scene.segment.publicId));
  const parts =
    card.kind === 'writing' && card.wordId > 0 && found.length > 0
      ? await writingSceneParts(AppDataSource, found)
      : undefined;
  res.json(parts?.length ? { scenes: found, parts } : { scenes: found });
}

/** The words of one sentence, to choose which ones to study. */
export async function getStudySentence(req: Request, res: Response): Promise<void> {
  const user = assertUser(req);
  const { segment } = req.query;
  if (!isPublicId(segment)) throw new InvalidRequestError('Expected a sentence');
  const id = (await segmentIds([segment])).get(segment);
  const vocabulary = await vocabularyOf(AppDataSource, user);
  const words = id ? await sentenceWords(AppDataSource, user.id, vocabulary, id, localeOf(req.query.locale)) : null;
  if (!words) throw new NotFoundError('Sentence not found');
  res.json({ words });
}

/** A page of the reader's cards with their history. `content=1` adds the entry and the scene, in smaller pages. */
export async function exportStudy(req: Request, res: Response): Promise<void> {
  const user = assertUser(req);
  const after = readBoundedInt(req.query.after, { fallback: 0, min: 0, max: Number.MAX_SAFE_INTEGER });
  if (after === null) throw new InvalidRequestError('Invalid page');
  const content = req.query.content === '1';
  const page = await exportStudyPage(AppDataSource, user, {
    after: String(after),
    limit: content ? 40 : 500,
    content,
    locale: localeOf(req.query.locale),
  });
  if (after > 0) {
    res.json(page);
    return;
  }
  const [settings, decks, total] = await Promise.all([
    loadStudySettings(AppDataSource, user.id),
    exportStudyDecks(AppDataSource, user.id),
    countStudyCards(AppDataSource, user.id),
  ]);
  res.json({ ...page, total, settings, rules: rulesOf(settings), decks });
}
