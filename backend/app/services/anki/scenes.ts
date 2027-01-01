import { randomInt } from 'node:crypto';
import type { DataSource } from 'typeorm';
import type { AddonScene, AddonScenes } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { formatMs, sentenceValues, tokensToAnkiFurigana } from '@brigadasos/nadeshiko-shared/ankiFields';
import { bookChapterName, isAudiobook } from '@brigadasos/nadeshiko-shared/episodeName';
import type { UserPreferences } from '@app/models/User';
import type { WordAttributionLookup } from '@app/services/search/segmentDocument/wordAttribution';
import { loadCardsByKey } from '@app/services/study/cards';
import { findWords } from '@app/services/study/import/words';
import { pickScenes, sceneTitles, type StudyScene, segmentIdsOf } from '@app/services/study/scenes';
import { type StudyReader, sceneReader } from '@app/services/study/session';
import { config } from '@config/config';
import { isOnHold } from './hold';

/** Other scenes for a card of Anki: the ones the study would show for its word. */
export async function otherScenes(
  db: DataSource,
  reader: StudyReader,
  wanted: { word: string; reading?: string; exclude: readonly string[]; limit: number; locale: 'en' | 'es' },
  lookup: WordAttributionLookup,
): Promise<AddonScenes> {
  const { word, reading, exclude, limit, locale } = wanted;
  if (await isOnHold(db)) return { scenes: [], why: 'hold' };
  const [found = 'unknown'] = await findWords(db, reader.id, [{ word, reading, state: 'review' }], lookup);
  if (typeof found === 'string') return { scenes: [], why: found };
  const shown = await segmentIdsOf(db, exclude);
  const { key, wordId } = found;
  const source = (await loadCardsByKey(db, reader.id, [key])).get(key)?.source_id ?? 0;
  const title = (await sceneTitles(db, reader.id, [source])).get(source);
  const request = { key, wordId, recent: [...shown.values()], seed: randomInt(2_000_000_000), count: limit, title };
  const picked = (await pickScenes(db, [request], await sceneReader(db, reader))).get(key) ?? [];
  const scenes = picked.filter(({ segment }) => !exclude.includes(segment.publicId));
  return { scenes: scenes.map((scene) => sceneOf(scene, reader.preferences, locale)), why: null };
}

/** The title as the reader has it on the site. */
function titleOf({ nameEn, nameRomaji, nameJa }: StudyScene['media'], { mediaNameLanguage }: UserPreferences): string {
  const names =
    mediaNameLanguage === 'JAPANESE'
      ? [nameJa, nameEn, nameRomaji]
      : mediaNameLanguage === 'ROMAJI'
        ? [nameRomaji, nameEn, nameJa]
        : [nameEn, nameRomaji, nameJa];
  return names.find((name) => name.trim()) ?? '';
}

function sceneOf(
  { segment, media, wordTokens }: StudyScene,
  preferences: UserPreferences,
  locale: 'en' | 'es',
): AddonScene {
  const { publicId, urls, textJa, textEn, textEs } = segment;
  const text = textJa.content;
  const tokens = textJa.tokens ?? [];
  const mediaTitle = titleOf(media, preferences);
  const [picture, sound] = [`${publicId}.webp`, `${publicId}.mp3`];
  const word = wordTokens.flatMap((i) => tokens[i] ?? []);
  const context = { image: picture, audio: sound, mediaTitle, origin: config.BASE_URL, word };
  const languages = preferences.translationLanguages ?? [locale === 'es' ? 'ES' : 'EN'];
  return {
    id: publicId,
    sentence: tokensToAnkiFurigana(
      text,
      tokens.map(({ s, b, e }) => ({ s, b, e })),
      wordTokens,
    ),
    reading: tokensToAnkiFurigana(text, tokens, wordTokens),
    translations: Object.fromEntries(
      languages.map((language) => (language === 'ES' ? ['es', textEs.content] : ['en', textEn.content])),
    ),
    title: mediaTitle,
    episode: media.airingFormat === 'MOVIE' ? null : segment.episode,
    chapter: isAudiobook(media) && segment.episodeTitle ? bookChapterName(segment.episodeTitle) : null,
    time: formatMs(segment.startTimeMs),
    url: `${config.BASE_URL}/sentence/${publicId}`,
    picture,
    sound,
    values: sentenceValues({ segment, media }, context),
    media: [
      { name: picture, url: urls.imageUrl },
      { name: sound, url: urls.audioUrl },
    ],
  };
}
