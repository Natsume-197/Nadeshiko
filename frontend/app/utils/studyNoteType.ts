import type { KanjiExercise } from '@brigadasos/nadeshiko-shared/studyApi';
import { escapeHtml } from '~/utils/ankiWord';
import type { AnkiNoteType } from '~/utils/ankiPackage';
import { writingPrompt } from '~/utils/studyWriting';
import type { CardLook, StudyScene } from '~/utils/study';
import type { CardFace } from '~/utils/studyCardFace';

/**
 * Our own card for Anki, drawn to match `StudyNadeshikoCard`: the same parts, sizes and colours, light and dark. It has
 * to stand on its own there, so its styles are plain CSS and its only script plays the word's recording.
 */

/** Fixed for good: Anki tells one look from another by this number. */
const NOTE_TYPE_ID = 1797897600001;

const kanjiNoteType: AnkiNoteType = {
  id: 1797897600004,
  name: 'Nadeshiko Kanji',
  fields: ['Kanji', 'Hint', 'Writing'],
  front: '{{#Writing}}{{Hint}}{{/Writing}}{{^Writing}}<div lang="ja">{{Kanji}}</div>{{/Writing}}',
  back: '<div lang="ja">{{Kanji}}</div>{{Hint}}',
  css: '.card{text-align:center;font-size:24px}.card div[lang=ja]{font-size:96px}',
};

export function kanjiNote(exercise: KanjiExercise, scene?: StudyScene | null) {
  const { character, readings, meanings, skill } = exercise;
  const prompt = writingPrompt(exercise, scene);
  const hint = [meanings.join(', '), readings.map((r) => r.replaceAll('.', '')).join(' ・ ')]
    .filter(Boolean)
    .map(escapeHtml)
    .join('<br>');
  if (prompt) {
    const sentence = (text: string) => prompt.chunks.map(escapeHtml).join(`<b>${escapeHtml(text)}</b>`);
    return {
      noteType: {
        ...kanjiNoteType,
        id: 1797897600005,
        name: 'Nadeshiko Writing',
        fields: ['Cue', 'Answer', 'Word', 'Meaning'],
        front: '{{Cue}}',
        back: '{{Answer}}<div lang="ja">{{Word}}</div>{{Meaning}}',
      },
      fields: [sentence(prompt.cue), sentence(prompt.answer), escapeHtml(character), hint],
    };
  }
  return { noteType: kanjiNoteType, fields: [escapeHtml(character), hint, skill === 'writing' ? '1' : ''] };
}

export interface NoteTypeOptions {
  /** Shows how the sentence is read from the start; tapping the sentence always turns it on and off. */
  showReadings: boolean;
  /** Keeps the translation covered until it is tapped. */
  coverTranslation: boolean;
  showTranslation: string;
  showSentence: string;
  /** What the reader moved to the front or took out. A template knows nothing of how new a card is. */
  look: Pick<CardLook, 'front' | 'frontReading' | 'picture' | 'pitch'>;
  /** What a card by ear is called, and what it asks. */
  byEar: { label: string; question: string };
}

/** What the front of the card asks with. A `hint` is the sentence, covered until it is tapped. */
export type CardFront = 'word' | 'sentence' | 'both' | 'hint';

/** What one card asks with. A word that is written like another one needs its sentence in sight to be told apart. */
export const asksWith = (front: CardFront, isAmbiguous: boolean): CardFront =>
  isAmbiguous && front !== 'sentence' ? 'both' : front;

const FIELDS = {
  Word: 'word',
  WordFurigana: 'furigana',
  WordReading: 'reading',
  WordAudio: 'wordAudio',
  Pitch: 'pitch',
  Meaning: 'meaning',
  Note: 'note',
  Sentence: 'sentence',
  SentenceFurigana: 'sentenceFurigana',
  Translation: 'translation',
  Picture: 'picture',
  SentenceAudio: 'sentenceAudio',
  Source: 'source',
  Link: 'link',
} as const satisfies Record<string, keyof CardFace>;

/** Named as in the community's designs, so that a note that changes to one of them goes on asking the same way. */
const FIELD_NAMES = [...Object.keys(FIELDS), 'IsSentenceCard', 'IsWordAndSentenceCard', 'IsAudioCard', 'IsClickCard'];

/** The fields of one note, in the note type's order. */
export function nadeshikoFields(face: CardFace, front: CardFront | 'sound'): string[] {
  const asks = (front === 'sound' ? face.sentenceAudio : face.sentence) ? front : 'word';
  return [
    ...Object.values(FIELDS).map((part) => face[part]),
    asks === 'sentence' ? 'x' : '',
    asks === 'both' ? 'x' : '',
    asks === 'sound' ? 'x' : '',
    asks === 'hint' ? 'x' : '',
  ];
}

const PLAY_WORD =
  "var p=event.target.closest('.nd-pattern'),a=p&&p.querySelector('audio');if(a){a.currentTime=0;a.play()}";
const SHOW_READINGS = "this.classList.toggle('is-open')";
const UNCOVER = "this.classList.remove('is-covered')";
const SHOW_PICTURE = "this.classList.toggle('is-shown')";

const picture = (isCovered: boolean) =>
  `{{#Picture}}<div class="nd-picture {{Tags}}{{^Link}} is-own{{/Link}}${isCovered ? ' is-asked tappable' : ''}" onclick="${SHOW_PICTURE}">{{Picture}}</div>{{/Picture}}`;

const front = ({ byEar, showSentence, look }: NoteTypeOptions) => `<div class="nd nd-front">
{{#IsAudioCard}}<p class="nd-ear">${byEar.label}</p>
{{SentenceAudio}}
<p class="nd-ask">${byEar.question}</p>{{/IsAudioCard}}
{{^IsAudioCard}}
${look.picture === 'front' || look.picture === 'covered' ? picture(look.picture === 'covered') : ''}
{{^IsSentenceCard}}<div class="nd-word" lang="ja">${look.frontReading === 'always' ? '{{furigana:WordFurigana}}' : '{{Word}}'}</div>{{/IsSentenceCard}}
{{#IsSentenceCard}}<div class="nd-sentence" lang="ja">{{Sentence}}</div>{{/IsSentenceCard}}
{{#IsWordAndSentenceCard}}<div class="nd-sentence ${look.front === 'both' ? 'nd-both' : 'nd-hint'}" lang="ja">{{Sentence}}</div>{{/IsWordAndSentenceCard}}
{{#IsClickCard}}<div class="is-covered tappable" onclick="${UNCOVER}"><span class="nd-cover">${showSentence}</span><div class="nd-lines nd-sentence nd-hint" lang="ja">{{Sentence}}</div></div>{{/IsClickCard}}
{{/IsAudioCard}}
</div>`;

/** What the reader's own card brought can be a sound without its sentence. */
const HAS_SCENE =
  '{{#Sentence}} has-scene{{/Sentence}}{{^Sentence}}{{#SentenceAudio}} has-scene{{/SentenceAudio}}{{/Sentence}}';

const back = ({
  showReadings,
  coverTranslation,
  showTranslation,
  look,
}: NoteTypeOptions) => `<div class="nd nd-back${HAS_SCENE}${look.picture === 'never' ? '' : '{{#Picture}} has-picture{{/Picture}}'}">
<div class="nd-about">
<div class="nd-top">
<div class="nd-headword" lang="ja">{{furigana:WordFurigana}}{{#WordAudio}}<span class="nd-hear">{{WordAudio}}</span>{{/WordAudio}}</div>
${look.pitch ? `{{#Pitch}}<div class="nd-pitch" onclick="${PLAY_WORD}">{{Pitch}}</div>{{/Pitch}}` : ''}
</div>
{{Meaning}}
{{#Note}}<div class="nd-note">{{Note}}</div>{{/Note}}
</div>
${look.picture === 'never' ? '' : picture(false)}
<div class="nd-scene">
<div class="nd-line">
{{SentenceAudio}}
{{#Sentence}}<div class="nd-sentence tappable${showReadings ? ' is-open' : ''}" lang="ja" onclick="${SHOW_READINGS}"><span class="nd-plain">{{Sentence}}</span><span class="nd-ruby">{{furigana:SentenceFurigana}}</span></div>{{/Sentence}}
</div>
{{#Translation}}<div class="nd-translation${coverTranslation ? ' is-covered tappable' : ''}"${coverTranslation ? ` onclick="${UNCOVER}"` : ''}>${coverTranslation ? `<span class="nd-cover">${showTranslation}</span>` : ''}<div class="nd-lines">{{Translation}}</div></div>{{/Translation}}
{{#Source}}<div class="nd-source"><a href="{{Link}}">{{Source}}</a></div>{{/Source}}
</div>
</div>`;

const SPEAKER =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M14 3.23v2.06" +
  'c2.89.86 5 3.54 5 6.71s-2.11 5.84-5 6.7v2.07c4-.91 7-4.49 7-8.77s-3-7.86-7-8.77M16.5 12c0-1.77-1-3.29-2.5-4.03v8.05' +
  'c1.5-.73 2.5-2.25 2.5-4.02M3 9v6h4l5 5V4L7 9z\'/%3E%3C/svg%3E")';

const CSS = `/* Nadeshiko: https://nadeshiko.co */
.card {
  --page: #fcfcfb; --surface: #fff; --lift: rgb(40 30 25 / 0.04); --hover: #f6f5f4; --button: #f6f5f4;
  --line: #ebeae8; --ink: #232120; --muted: #4d4a48; --hit: #c92f32;
  margin: 0;
  padding: 12px;
  background: var(--page);
  color: var(--ink);
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Hiragino Sans", "Noto Sans CJK JP", "Noto Sans JP", "Yu Gothic UI", Meiryo, sans-serif;
  font-size: 16px;
  line-height: 1.5;
  text-align: start;
}
.card.nightMode, .card.night_mode, .nightMode .card, .night_mode .card {
  --page: #191919; --surface: #252526; --lift: rgb(255 255 255 / 0.06); --hover: #2c2c2c; --button: #333;
  --line: #3c3c3c; --ink: #e8e8e8; --muted: #a8a8a8; --hit: #ff7976;
  background: var(--page);
  color: var(--ink);
}
.nd, .nd * { box-sizing: border-box; }
.nd { max-width: 796px; margin: 0 auto; border: 1px solid var(--line); border-radius: 14px; background: var(--surface); }
.nd p, .nd ol { margin: 0; padding: 0; list-style: none; }

.nd-front { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 18px; min-height: min(560px, calc(100vh - 26px)); padding: 32px 20px 40px; text-align: center; }
.nd-word, .nd-headword { font-weight: 700; overflow-wrap: anywhere; }
.nd-word { font-size: clamp(44px, 14vw, 84px); line-height: 1.2; }
.nd-word rt { font-size: 0.3em; font-weight: 500; color: var(--muted); }
.nd-front .nd-sentence { max-width: 34ch; font-size: clamp(22px, 6vw, 32px); line-height: 1.6; }
.nd-front .nd-both { font-size: clamp(18px, 5vw, 24px); }
.nd-front .nd-hint { font-size: clamp(16px, 4.4vw, 20px); color: var(--muted); }
.nd-ear { font-size: 14px; color: var(--muted); }
.nd-ask { font-size: 20px; font-weight: 600; }
.nd-sentence b { font-weight: inherit; color: var(--hit); text-decoration: underline; text-decoration-thickness: 2px; text-underline-offset: 3px; }

.nd-back { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; }
.nd-about { padding: 18px 20px 0; }
.nd-back:not(.has-scene) .nd-about { padding-bottom: 18px; }
.nd-back:not(.has-scene) .nd-scene { display: none; }
.nd-top { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 4px 20px; }
.nd-headword { font-size: clamp(34px, 9vw, 46px); line-height: 1.35; }
.nd-headword rt { font-size: 0.36em; font-weight: 500; color: var(--muted); }
.nd-hear { margin-inline-start: 12px; font-size: 16px; vertical-align: middle; }

.nd-pitch { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; }
.nd-pattern { display: inline-flex; align-items: center; gap: 6px; }
.nd-has-audio { cursor: pointer; }
.nd-has-audio::before { content: ""; flex: 0 0 auto; width: 24px; height: 24px; background: var(--muted); -webkit-mask: ${SPEAKER} center / 15px no-repeat; mask: ${SPEAKER} center / 15px no-repeat; }
.nd-pattern svg { display: block; overflow: visible; --pitch: rgb(96 165 250); }
.nd-pattern .nd-atamadaka { --pitch: rgb(248 113 113); }
.nd-pattern .nd-nakadaka { --pitch: rgb(251 146 60); }
.nd-pattern .nd-odaka { --pitch: rgb(74 222 128); }
.nd-pitch-line { fill: none; stroke: var(--pitch); stroke-width: 2; stroke-linejoin: round; }
.nd-pitch-dot { fill: var(--pitch); }
.nd-pitch-next { fill: var(--surface); stroke: var(--pitch); stroke-width: 2; }
.nd-pitch-kana { fill: var(--pitch); font-size: 14px; font-weight: 700; text-anchor: middle; dominant-baseline: middle; }

.nd-senses { display: flex; flex-direction: column; gap: 6px; margin-top: 12px !important; }
.nd-senses li { display: flex; gap: 10px; line-height: 1.45; text-align: start; }
.nd-number { flex: 0 0 auto; min-width: 1ch; font-variant-numeric: tabular-nums; color: var(--muted); }
.nd-gloss { display: flex; min-width: 0; flex-direction: column; font-size: 17px; }
.nd-pos { font-size: 12px; color: var(--muted); }
.nd-own { margin-top: 12px; font-size: 17px; }
.nd-note { margin-top: 12px; font-size: 14px; color: var(--muted); }
.nd-more summary, .nd-covered summary { margin-top: 6px; padding: 6px 0; font-size: 13px; font-weight: 600; color: var(--muted); cursor: pointer; list-style: none; }
.nd-more summary::-webkit-details-marker, .nd-covered summary::-webkit-details-marker { display: none; }
.nd-more[open] summary, .nd-covered[open] summary { display: none; }

.nd-picture { aspect-ratio: 16 / 9; overflow: hidden; background: var(--hover); }
.nd-picture img { display: block; width: 100%; height: 100%; max-width: none; max-height: none; object-fit: cover; }
.nd-picture.is-own { aspect-ratio: auto; background: none; }
.nd-picture.is-own img { width: auto; height: auto; max-width: 100%; max-height: min(56vh, 440px); margin: 0 auto; }
.nd-front .nd-picture { width: min(100%, 420px); border-radius: 10px; }
.nd-front .nd-picture.is-own img { max-height: min(34vh, 240px); }
.nd-picture.NSFW img, .nd-picture.is-asked img { filter: blur(28px); cursor: pointer; }
.nd-picture.is-shown img { filter: none; }
.nd-scene { padding: 0 20px 18px; }
.nd-line { display: flex; align-items: flex-start; gap: 10px; }
.nd-line .nd-sentence { min-width: 0; flex: 1; padding-top: 4px; font-size: clamp(19px, 5vw, 23px); line-height: 1.6; overflow-wrap: anywhere; }
.nd-ruby, .is-open .nd-plain { display: none; }
.is-open .nd-ruby { display: inline; }
.nd-ruby rt { font-size: 0.5em; color: var(--muted); }
.nd-translation { margin-top: 8px; line-height: 1.45; color: var(--muted); }
.nd-lines > div + div { margin-top: 4px; }
.nd-cover { display: none; }
.is-covered { padding: 8px 12px; border-radius: 8px; background: var(--lift); font-size: 14px; cursor: pointer; }
.is-covered .nd-cover { display: inline; }
.is-covered .nd-lines { display: none; }
.nd-source { margin-top: 10px; font-size: 13px; }
.nd-source a { color: var(--muted); text-decoration: none; }

.nd .replay-button, .nd .replaybutton { display: inline-flex; flex: 0 0 auto; align-items: center; justify-content: center; width: 36px; height: 36px; margin: 0; border: 1px solid var(--line); border-radius: 8px; background: var(--button); color: var(--muted); text-decoration: none; }
.nd .replay-button > *, .nd .replaybutton > * { display: none; }
.nd .replay-button::before, .nd .replaybutton::before { content: ""; width: 20px; height: 20px; background: currentColor; -webkit-mask: ${SPEAKER} center / contain no-repeat; mask: ${SPEAKER} center / contain no-repeat; }
.nd-front .replay-button, .nd-front .replaybutton { width: 128px; height: 128px; border: 2px solid var(--hit); border-radius: 50%; background: none; color: var(--hit); }
.nd-front .replay-button::before, .nd-front .replaybutton::before { width: 48px; height: 48px; }

@media (min-width: 760px) {
  .nd-back.has-picture { grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); gap: 0 22px; padding: 22px; }
  .has-picture .nd-about { padding: 0; }
  .has-picture .nd-picture { align-self: start; border-radius: 10px; }
  .has-picture .nd-scene { grid-column: 1 / -1; margin-top: 18px; padding: 16px 0 0; border-top: 1px solid var(--line); }
}
`;

export function nadeshikoNoteType(options: NoteTypeOptions): AnkiNoteType {
  return {
    id: NOTE_TYPE_ID,
    name: 'Nadeshiko',
    fields: FIELD_NAMES,
    front: front(options),
    back: back(options),
    css: CSS,
  };
}
