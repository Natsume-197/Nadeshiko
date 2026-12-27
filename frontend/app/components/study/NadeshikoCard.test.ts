// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';
import { cardOfTheirs, ownScene, reviewSchedule, scene, studyCard, TABERU } from '../../../test/study-fixtures';
import { studyI18n } from '../../../test/study-i18n';
import { type CardLook, OPEN_LOOK, type StudyCard } from '~/utils/study';

const englishMode = ref('show');
const spanishMode = ref('show');
const languages = ref(['EN', 'ES']);
const blurs = ref(false);
/** What the word's own player was asked for. */
const heard: string[] = [];
const speeds: unknown[] = [];
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({ formatNumber: String }));
vi.stubGlobal('useLocalePath', () => (path: string) => path);
vi.stubGlobal('useMediaName', () => ({ mediaName: (media: { nameEn: string }) => media.nameEn }));
vi.stubGlobal('useContentRating', () => ({ shouldBlur: () => blurs.value }));
vi.stubGlobal('useTranslationVisibility', () => ({ englishMode, spanishMode }));
vi.stubGlobal('useTranslationLanguages', () => ({ languages, dictionaryGlossLanguages: ref(['en']) }));
vi.stubGlobal('useHeadwordAudio', () => ({
  playingUrl: ref(''),
  playHeadword: (audioUrl: string, speed: number) => {
    heard.push(audioUrl);
    speeds.push(speed);
  },
  stopHeadword: () => void heard.push('stop'),
}));
/** The kanji the dictionary was asked for. It has no card of 払. */
const kanjiAsked: string[] = [];
vi.mock('~/utils/kanjiLookup', () => ({
  fetchKanji: async (character: string, language: string) => {
    kanjiAsked.push(character);
    const card = { character, meanings: ['one', 'two', 'three', 'four'], meaningsLanguage: language };
    return { card: character === '払' ? null : card };
  },
}));
vi.mock('~/components/search/segment/PitchPattern.vue', () => ({
  default: {
    props: ['pattern'],
    emits: ['play'],
    template: '<button class="pitch" @click="$emit(\'play\', pattern.audioUrl)">[{{ pattern.downstep }}]</button>',
  },
}));

import CardKanji from './CardKanji.vue';
import CardPicture from './CardPicture.vue';
import NadeshikoCard from './NadeshikoCard.vue';

type Props = { revealed?: boolean; playing?: boolean; heard?: boolean; look?: Partial<CardLook> };
function render(card: StudyCard = studyCard(), { look, ...props }: Props = {}) {
  return mount(NadeshikoCard, {
    props: { card, revealed: true, playing: false, ...props, look: { ...OPEN_LOOK, ...look } },
    global: {
      components: { StudyCardPicture: CardPicture, StudyCardKanji: CardKanji },
      stubs: {
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        UiBaseIcon: true,
        StudyCardsDot: { props: ['standing'], template: '<i :data-standing="standing" />' },
        UiAudioButton: { template: '<button class="listen"><slot /></button>' },
        SearchSegmentTokenText: {
          props: ['tokens', 'showReadings'],
          emits: ['token-click'],
          template:
            '<span @click="$emit(\'token-click\', tokens[0].s)"><template v-for="token in tokens"><ruby v-for="part in (showReadings !== undefined && token.f) || [{ t: token.s }]">{{ part.t }}<rt v-if="part.r">{{ part.r }}</rt></ruby></template></span>',
        },
      },
    },
  });
}
const at = (page: ReturnType<typeof render>, id: string) => page.find(`[data-testid="${id}"]`);

beforeEach(() => {
  englishMode.value = 'show';
  spanishMode.value = 'show';
  languages.value = ['EN', 'ES'];
  blurs.value = false;
  heard.length = 0;
  speeds.length = 0;
  kanjiAsked.length = 0;
});

describe('the front', () => {
  const front = (card: StudyCard, side: CardLook['front'] = 'word', look: Partial<CardLook> = {}) =>
    render(card, { revealed: false, look: { ...look, front: side } });
  const known = (more: Partial<StudyCard> = {}) => studyCard(undefined, { schedule: reviewSchedule(), ...more });

  test('asks with the word alone, and says when it is new', () => {
    const page = front(studyCard());
    expect(page.text()).toBe('New word食べる');
    expect(front(studyCard(undefined, { schedule: reviewSchedule() })).text()).toBe('食べる');
  });

  test('asks with the sentence, with the word marked in it', () => {
    const page = front(studyCard(undefined, { schedule: reviewSchedule() }), 'sentence');
    expect(page.text()).toBe('毎日パンを食べる');
    expect(page.find('.nd-word-hit').text()).toBe('食べる');
  });

  test('a word written like another shows its sentence too', () => {
    const page = front(studyCard(undefined, { schedule: reviewSchedule(), ambiguous: true }));
    expect(page.text()).toBe('食べる毎日パンを食べる');
  });

  test('without a scene, it asks with the word even for a reader who prefers sentences', () => {
    for (const side of ['sentence', 'both', 'hint'] as const)
      expect(front(known({ scene: null }), side).text()).toBe('食べる');
  });

  test('asks with the word and its sentence', () => {
    expect(front(known(), 'both').text()).toBe('食べる毎日パンを食べる');
  });

  test('keeps the sentence covered until it is asked for, and covers the next one', async () => {
    const page = front(known(), 'hint');
    expect(page.text()).toBe('食べるShow sentence');
    await at(page, 'study-front-hint').trigger('click');
    expect(page.text()).toBe('食べる毎日パンを食べる');
    await page.setProps({ card: known({ scene: scene('scene-2') }) });
    expect(page.text()).toBe('食べるShow sentence');
    // Nobody could tell this one from the other without it.
    expect(front(known({ ambiguous: true }), 'hint').text()).toBe('食べる毎日パンを食べる');
  });

  test.each([
    ['never', false, false],
    ['new', true, false],
    ['always', true, true],
  ] as const)('has the reading over the word: %s', (frontReading, ofNew, ofKnown) => {
    const reads = (card: StudyCard) => front(card, 'word', { frontReading }).find('ruby rt').exists();
    expect([reads(studyCard()), reads(known())]).toEqual([ofNew, ofKnown]);
  });

  test('has the reading of a word that comes without its furigana above it', () => {
    const word = { ...TABERU, furigana: undefined };
    const shown = (frontReading: CardLook['frontReading']) =>
      at(front(known({ word }), 'word', { frontReading }), 'study-front-reading');
    expect(shown('always').text()).toBe('たべる');
    expect(shown('never').exists()).toBe(false);
  });

  test.each([
    ['back', false, true],
    ['front', true, true],
    ['covered', true, true],
    ['never', false, false],
  ] as const)('the picture goes where the reader has it: %s', (picture, onFront, onBack) => {
    const has = (revealed: boolean) => at(render(known(), { revealed, look: { picture } }), 'study-picture').exists();
    expect([has(false), has(true)]).toEqual([onFront, onBack]);
  });

  test('a covered picture shows when asked, and with the answer it is in sight', async () => {
    const page = front(known(), 'word', { picture: 'covered' });
    const isCovered = () => page.find('.card-picture').classes().includes('is-covered');
    expect(isCovered()).toBe(true);
    await at(page, 'study-picture-cover').trigger('click');
    expect(isCovered()).toBe(false);
    await page.setProps({ card: known({ scene: scene('scene-2') }) });
    expect(isCovered()).toBe(true);
    await page.setProps({ revealed: true });
    expect(isCovered()).toBe(false);
  });

  test('has a button for what it says, when it says something', async () => {
    const page = render(known(), { revealed: false, heard: true });
    await at(page, 'study-front-play').trigger('click');
    expect(page.emitted('play')).toHaveLength(1);
    expect(at(front(known()), 'study-front-play').exists()).toBe(false);
  });
});

describe('the back', () => {
  test('pressing the word opens it, unless there is no connection to ask with', async () => {
    const page = render();
    await at(page, 'study-answer-word').find('span').trigger('click');
    expect(page.emitted('search')).toEqual([['食べる']]);
    expect(
      at(render({ ...studyCard(), kept: true }), 'study-answer-word')
        .find('span')
        .exists(),
    ).toBe(false);
  });

  test('has the word with its reading, its meaning, the scene and where it is from', () => {
    const page = render();
    expect(at(page, 'study-answer-word').text()).toBe('食たべる');
    expect(at(page, 'study-answer-word').find('ruby rt').text()).toBe('た');
    expect(
      at(page, 'study-senses')
        .findAll('li')
        .map((sense) => sense.text()),
    ).toEqual(['1Ichidan verbto eat', '2to live on <a salary>']);
    expect(at(page, 'study-picture').attributes('src')).toBe('https://cdn.test/scene-1.webp');
    expect(at(page, 'study-sentence').text()).toBe('毎日パンを食べる');
    expect(at(page, 'study-translation-EN').text()).toBe('I eat bread every day.');
    expect(at(page, 'study-source').text()).toBe('Bread & Co · Episode 1 · 0:01:23');
  });

  test('past three meanings the rest open on demand, and close again on the next card', async () => {
    const senses = ['one', 'two', 'three', 'four'].map((text) => ({ definitions: [{ lang: 'en', text }] }));
    const word = { ...TABERU, entries: [{ dictionary: 'jmdict', senses }] };
    const page = render(studyCard('a', { word }));
    expect(at(page, 'study-senses').text()).not.toContain('four');
    await at(page, 'study-more-senses').trigger('click');
    expect(at(page, 'study-senses').text()).toContain('four');
    await page.setProps({ card: studyCard('b', { word }) });
    expect(at(page, 'study-senses').text()).not.toContain('four');
  });

  test('the reader’s own meaning takes the dictionary’s place, with their note under it', () => {
    const page = render(studyCard(undefined, { meaning: 'comer', note: 'irregular no' }));
    expect(at(page, 'study-own-meaning').text()).toBe('comer');
    expect(at(page, 'study-note').text()).toBe('irregular no');
    expect(at(page, 'study-senses').exists()).toBe(false);
  });

  test('a reader without a scene sees the word and is told so', () => {
    const page = render(studyCard(undefined, { scene: null }));
    expect(at(page, 'study-answer-word').text()).toBe('食たべる');
    expect(at(page, 'study-no-scene').exists()).toBe(true);
    expect(at(page, 'study-picture').exists()).toBe(false);
  });

  test('says of the word what the reader wants to know of it, and nothing else', async () => {
    const usual = render();
    expect([usual.find('.pitch').exists(), at(usual, 'study-rank').exists()]).toEqual([true, false]);
    expect(kanjiAsked).toEqual([]);

    const word = { ...TABERU, frequency: 155 };
    const page = render(studyCard(undefined, { word }), { look: { pitch: false, rank: true, kanji: true } });
    await flushPromises();
    expect(page.find('.pitch').exists()).toBe(false);
    expect(at(page, 'study-rank').text()).toContain('155');
    expect(at(page, 'study-kanji').text()).toBe('食one, two, three');
    expect(at(page, 'study-kanji').find('a').attributes('href')).toBe('/kanji/食');
  });

  test.each([
    ['new', 0, 'New'],
    ['learning', 0, 'Learning'],
    ['relearning', 3, 'Learning'],
    ['review', 20, 'Young'],
    ['review', 21, 'Mature'],
  ] as const)('says how the word is going for whoever wants it: %s, %i days', (state, intervalDays, name) => {
    const card = studyCard(undefined, { schedule: reviewSchedule({ state, intervalDays }) });
    expect(at(render(card), 'study-standing').exists()).toBe(false);
    const page = render(card, { look: { standing: true } });
    expect(at(page, 'study-standing').text()).toBe(name);
    expect(at(page, 'study-standing').find('i').attributes('data-standing')).toBe(name.toLowerCase());
    expect(at(render(card, { revealed: false, look: { standing: true } }), 'study-standing').exists()).toBe(false);
  });

  test('all of it is written as big as the reader wants, on both sides', () => {
    const scaleOf = (revealed: boolean, textSize: CardLook['textSize']) =>
      render(studyCard(), { revealed, look: { textSize } }).attributes('style');
    expect([scaleOf(false, 'small'), scaleOf(true, 'normal'), scaleOf(true, 'largest')]).toEqual([
      '--card-text: 0.85;',
      '--card-text: 1;',
      '--card-text: 1.3;',
    ]);
  });

  test('the kanji are asked for before the answer, to be there with it, and only while there is a connection', async () => {
    const look = { kanji: true };
    const page = render(undefined, { revealed: false, look });
    await flushPromises();
    expect([kanjiAsked, page.text().includes('one, two')]).toEqual([['食'], false]);
    await page.setProps({ revealed: true });
    expect(at(page, 'study-kanji').exists()).toBe(true);

    kanjiAsked.length = 0;
    render({ ...studyCard(), kept: true }, { look });
    expect(kanjiAsked).toEqual([]);
    // One without a card in the dictionary leaves no empty place.
    const none = render(studyCard(undefined, { word: { ...TABERU, headword: '払う' } }), { look });
    await flushPromises();
    expect(at(none, 'study-kanji').exists()).toBe(false);
  });

  test('the word and the scene can be heard, one at a time', async () => {
    const page = render(undefined, { playing: true });
    await page.find('.pitch').trigger('click');
    expect(heard).toEqual(['https://cdn.test/pitch/taberu-2.opus']);
    expect(page.emitted('wordPlay')).toHaveLength(1);
    await page.setProps({ playing: false });
    await at(page, 'study-play').trigger('click');
    expect(page.emitted('play')).toHaveLength(1);
    await page.setProps({ playing: true });
    expect(heard).toEqual(['https://cdn.test/pitch/taberu-2.opus', 'stop']);
  });

  test('the word is said as slowly as the reader wants', async () => {
    await render().find('.pitch').trigger('click');
    await render(undefined, { look: { soundSpeed: 0.75 } })
      .find('.pitch')
      .trigger('click');
    expect(speeds).toEqual([1, 0.75]);
  });
});

describe('what the card brought from Anki', () => {
  test('is there in place of a scene: its sentence, its picture and its translation', () => {
    const page = render(cardOfTheirs());
    expect(at(page, 'study-sentence').text()).toBe('猫はパンを食べた。');
    expect(at(page, 'study-picture').attributes()).toMatchObject({
      src: '/d/own.v1.pass/picture-1.jpg',
      alt: 'Picture of your card',
    });
    expect(at(page, 'study-translation-own').text()).toBe('The cat ate <the bread>.');
    expect(at(page, 'study-source').text()).toBe('From your card');
    expect(at(page, 'study-translation-EN').exists()).toBe(false);
  });

  test('is not seen by whoever watches how the site is used', () => {
    const page = render(cardOfTheirs());
    const hidden = page.findAll('.ph-no-capture').map((part) => part.text() || part.find('img').attributes('src'));
    expect(hidden).toEqual(['/d/own.v1.pass/picture-1.jpg', '猫はパンを食べた。', 'The cat ate <the bread>.']);
    expect(render().find('.ph-no-capture').exists()).toBe(false);
  });

  test('asks with its sentence too, with the word marked in it', () => {
    const page = render(cardOfTheirs(), { revealed: false, look: { front: 'sentence' } });
    expect(page.find('.nd-word-hit').text()).toBe('食べた');
  });

  test('has its own recording of the word, apart from the sound of the sentence', async () => {
    const page = render(cardOfTheirs(), { playing: true });
    await at(page, 'study-word-sound').trigger('click');
    expect(heard).toEqual(['/d/own.v1.pass/word-1.ogg']);
    expect(page.emitted('wordPlay')).toHaveLength(1);
    await at(page, 'study-play').trigger('click');
    expect(page.emitted('play')).toHaveLength(1);
  });

  test('has only what there is of it', () => {
    const picture = render(cardOfTheirs({ own: ownScene({ sentence: null, sound: null, translation: null }) }));
    expect(['study-sentence', 'study-play', 'study-translation-own'].some((id) => at(picture, id).exists())).toBe(
      false,
    );
    expect(at(picture, 'study-no-scene').exists()).toBe(false);
    const sound = render(cardOfTheirs({ own: ownScene({ sentence: null, picture: null }) }));
    expect([at(sound, 'study-play').exists(), at(sound, 'study-picture').exists()]).toEqual([true, false]);
  });

  test('its translation is covered, or out, as the reader has theirs', async () => {
    const page = render(cardOfTheirs(), { look: { hideTranslation: true } });
    expect(at(page, 'study-translation-own').text()).toBe('Show translation');
    await at(page, 'study-translation-own').find('button').trigger('click');
    expect(at(page, 'study-translation-own').text()).toBe('The cat ate <the bread>.');
    englishMode.value = 'spoiler';
    expect(at(render(cardOfTheirs()), 'study-translation-own').text()).toBe('Show translation');
    englishMode.value = 'hidden';
    spanishMode.value = 'hidden';
    expect(at(render(cardOfTheirs()), 'study-translation-own').exists()).toBe(false);
  });
});

describe('a word that no scene says', () => {
  const definitions = [{ lang: 'en', text: 'to refund' }];
  const examples = [{ ja: '払い戻してもらう事を要求した。', en: 'She asked for a refund <now>.', text: '払い戻して' }];
  const word = {
    ...TABERU,
    headword: '払い戻す',
    entries: [{ dictionary: 'jmdict', senses: [{ definitions }, { definitions, examples }] }],
  };
  const card = studyCard(undefined, { scene: null, word });

  test('has the first sentence of its dictionary, with the word marked, and says there is no scene', () => {
    const page = render(card);
    expect(at(page, 'study-example').text()).toBe('払い戻してもらう事を要求した。');
    expect(at(page, 'study-example').find('.nd-word-hit').text()).toBe('払い戻して');
    expect(at(page, 'study-translation-EN').text()).toBe('She asked for a refund <now>.');
    expect(at(page, 'study-translation-ES').exists()).toBe(false);
    expect(at(page, 'study-no-scene').text()).toBe('No scene has this word yet');
  });

  test('its translation follows the same rules as a scene’s', async () => {
    const page = render(card, { look: { hideTranslation: true } });
    expect(page.text()).not.toContain('refund <now>');
    await at(page, 'study-translation-EN').find('button').trigger('click');
    expect(at(page, 'study-translation-EN').text()).toBe('She asked for a refund <now>.');
    englishMode.value = 'hidden';
    expect(at(render(card), 'study-translation-EN').exists()).toBe(false);
    expect(at(render(card), 'study-example').exists()).toBe(true);
  });

  test('without any sentence it still has its meaning', () => {
    const page = render(studyCard(undefined, { scene: null }));
    expect(at(page, 'study-example').exists()).toBe(false);
    expect(at(page, 'study-senses').exists()).toBe(true);
    expect(at(page, 'study-no-scene').exists()).toBe(true);
  });

  test('with a scene, the dictionary’s sentence stays out', () => {
    const page = render(studyCard(undefined, { word }));
    expect(at(page, 'study-example').exists()).toBe(false);
    expect(at(page, 'study-translation-EN').text()).toBe('I eat bread every day.');
  });
});

describe('translations', () => {
  test('follow the reader’s languages and what they hid', () => {
    languages.value = ['ES', 'EN'];
    englishMode.value = 'hidden';
    const page = render();
    expect(at(page, 'study-translation-ES').text()).toBe('Como pan todos los días.');
    expect(at(page, 'study-translation-EN').exists()).toBe(false);
  });

  test('covered ones show when asked, one at a time, and cover again on the next scene', async () => {
    const page = render(studyCard(), { look: { hideTranslation: true } });
    expect(at(page, 'study-translation-EN').text()).toBe('Show translation');
    await at(page, 'study-translation-EN').find('button').trigger('click');
    expect(at(page, 'study-translation-EN').text()).toBe('I eat bread every day.');
    expect(at(page, 'study-translation-ES').text()).toBe('Show translation');
    await page.setProps({ card: studyCard(undefined, { scene: scene('scene-2') }) });
    expect(at(page, 'study-translation-EN').text()).toBe('Show translation');
  });
});

test('a picture the reader asked to blur stays covered until they show it', async () => {
  blurs.value = true;
  const page = render();
  expect(page.find('.card-picture').classes()).toContain('is-covered');
  await at(page, 'study-picture-cover').trigger('click');
  expect(page.find('.card-picture').classes()).not.toContain('is-covered');
});
