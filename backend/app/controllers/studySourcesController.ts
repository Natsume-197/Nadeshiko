import type { Request, Response } from 'express';
import { isKanaUnit, KANA_MARKS, kanaUnits } from '@brigadasos/nadeshiko-shared/studyKana';
import {
  DEFAULT_SOURCE_OPTIONS,
  type KanjiSelection,
  type SourceOptions,
  type StudySourceTarget,
} from '@brigadasos/nadeshiko-shared/studyApi';
import { AppDataSource } from '@config/database';
import { InvalidRequestError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import { readBoundedInt } from '@app/controllers/readRequestInt';
import { assertReader, bodyOf, isPublicId, readId, type Body } from '@app/controllers/studyRequest';
import {
  type AddedSource,
  addSources,
  countSources,
  orderSources,
  removeSource,
  restoreSource,
  updateSource,
} from '@app/services/study/deckChanges';
import { watchEpisode } from '@app/services/study/heard';
import { readSourceOptions } from '@app/services/study/sourceOptions';
import { getCachedUserVocabulary } from '@app/services/vocabulary/repository';
import { recordOf } from '@brigadasos/nadeshiko-shared/records';

/** What gives new words to the decks of a reader: shows, lists and texts, and which of their words they want. */

/** Sources that one request brings. */
const MOST_SOURCES = 100;

const isSkill = (value: unknown): value is KanjiSelection['skill'] =>
  value === 'writing' || value === 'recognition' || value === 'both';

function readTarget(body: Body): StudySourceTarget {
  const { kind, list, media, episode, collection, text } = body;
  if (kind === 'kanji' && recordOf(body.kanji).unit === 'kana') {
    const { name, characters, skill } = recordOf(body.kanji);
    const units = typeof characters === 'string' ? kanaUnits(characters) : [];
    if (
      typeof name !== 'string' ||
      !name.trim() ||
      name.length > 80 ||
      units.length > 1000 ||
      !units.some(isKanaUnit) ||
      !units.every((unit) => isKanaUnit(unit) || KANA_MARKS.has(unit)) ||
      !isSkill(skill)
    )
      throw new InvalidRequestError('Invalid kana selection');
    return {
      kind,
      kanji: {
        name: name.trim(),
        unit: 'kana',
        characters: [...new Set(units)].join(''),
        skill,
      },
    };
  }
  if (kind === 'kanji') {
    const { name, characters, skill, unit, previous } = recordOf(body.kanji);
    if (
      (unit !== undefined && unit !== 'word' && unit !== 'character' && unit !== 'homophones') ||
      (previous !== undefined &&
        (typeof previous !== 'string' ||
          previous.length > 30000 ||
          !/^[\p{Unified_Ideograph}々〇]*$/u.test(previous))) ||
      typeof name !== 'string' ||
      !name.trim() ||
      name.length > 80 ||
      typeof characters !== 'string' ||
      characters.length > 30000 ||
      !/^[\p{Unified_Ideograph}々〇]+$/u.test(characters) ||
      (skill !== 'writing' && skill !== 'recognition' && skill !== 'both')
    )
      throw new InvalidRequestError('Invalid kanji selection');
    return {
      kind,
      kanji: {
        name: name.trim(),
        characters: [...new Set(characters)].join(''),
        skill,
        ...((unit === 'word' || unit === 'homophones') && {
          unit,
          ...(typeof previous === 'string' && { previous: [...new Set(previous)].join('') }),
        }),
      },
    };
  }
  if (kind === 'word_set' && typeof list === 'string') return { kind, list };
  if (kind === 'collection' && isPublicId(collection)) return { kind, collection };
  if (kind === 'media' && isPublicId(media)) return { kind, media };
  const textId = readId(text);
  if (kind === 'text' && textId) return { kind, text: textId };
  const number = readBoundedInt(episode, { fallback: -1, min: -1, max: 32_767 });
  if (kind === 'episode' && isPublicId(media) && number !== null && number >= 0)
    return { kind, media, episode: number };
  throw new InvalidRequestError('Invalid study source');
}

function readOptions(raw: unknown): SourceOptions {
  const { options, valid } = readSourceOptions(raw);
  if (!valid) throw new InvalidRequestError('Invalid options of a study source');
  return options;
}

export function readSources(raw: unknown): AddedSource[] {
  if (!Array.isArray(raw) || raw.length > MOST_SOURCES) {
    throw new InvalidRequestError(`Expected up to ${MOST_SOURCES} study sources`);
  }
  return raw.map((one) => {
    const { options, ...target } = recordOf(one);
    return { target: readTarget(target), options: options === undefined ? null : readOptions(options) };
  });
}

function idIn(req: Request): number {
  const id = readId(req.params.id);
  if (!id) throw new InvalidRequestError('Invalid id');
  return id;
}

/** Adds sources to a deck. */
export async function addStudySources(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const sources = readSources(bodyOf(req).sources);
  if (sources.length === 0) throw new InvalidRequestError('Expected study sources');
  res.status(201).json({ ids: await addSources(AppDataSource, user.id, idIn(req), sources) });
}

/** The order the sources of a deck give their words in: the ids given first, then the rest as they were. */
export async function orderStudySources(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const { ids } = bodyOf(req);
  if (!Array.isArray(ids) || ids.length > MOST_SOURCES || ids.some((id) => readId(id) === null)) {
    throw new InvalidRequestError('Expected the ids of the sources of the deck');
  }
  await orderSources(AppDataSource, user.id, idIn(req), ids);
  res.status(204).end();
}

export async function updateStudySource(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const { active, options, skill } = bodyOf(req);
  if ((active !== undefined && typeof active !== 'boolean') || (skill !== undefined && !isSkill(skill))) {
    throw new InvalidRequestError('Invalid study source');
  }
  await updateSource(AppDataSource, user.id, idIn(req), {
    active: active ?? null,
    options: options === undefined ? null : readOptions(options),
    skill: skill ?? null,
  });
  res.status(204).end();
}

export async function removeStudySource(req: Request, res: Response): Promise<void> {
  await removeSource(AppDataSource, assertReader(req).id, idIn(req));
  res.status(204).end();
}

export async function restoreStudySource(req: Request, res: Response): Promise<void> {
  await restoreSource(AppDataSource, assertReader(req).id, idIn(req));
  res.status(204).end();
}

/** What some options leave of these sources, before they are added or saved. */
export async function countStudySources(req: Request, res: Response): Promise<void> {
  const user = assertUser(req);
  const sources = readSources(bodyOf(req).sources).map(({ target, options }) => ({
    target,
    options: options ?? DEFAULT_SOURCE_OPTIONS,
  }));
  const vocabulary = await getCachedUserVocabulary(AppDataSource, user.id, user.vocabularyRevision ?? 0);
  res.json(await countSources(AppDataSource, user.id, vocabulary, sources));
}

/** Says that the reader has just watched an episode, to go over its words. */
export async function watchStudyEpisode(req: Request, res: Response): Promise<void> {
  const user = assertReader(req);
  const target = readTarget({ ...bodyOf(req), kind: 'episode' });
  if (target.kind !== 'episode') throw new InvalidRequestError('Only an episode can be watched');
  res.status(201).json(await watchEpisode(AppDataSource, user.id, target));
}
