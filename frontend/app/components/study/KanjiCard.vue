<script setup lang="ts">
import { mdiCogOutline } from '@mdi/js';
import { useLocalStorage } from '@vueuse/core';
import type { KanjiExercise, KanjiSimilarHint } from '@brigadasos/nadeshiko-shared/studyApi';
import type { StudyScene } from '~/utils/study';
import { inkCenterline, inkRibbon, type InkSample } from '~/utils/kanjiInk';
import {
  checkWriting,
  writingLevels,
  type WritingIssue,
  type WritingLevel,
  type Correction,
} from '~/utils/kanjiWriting';
import { writingPrompt } from '~/utils/studyWriting';
import KanjiStrokes from '~/components/search/segment/KanjiStrokes.vue';

const props = defineProps<{
  exercise: KanjiExercise;
  scene: StudyScene | null;
  revealed: boolean;
  /** True when the learner has never reviewed this card before (enables the first-time stroke primer). */
  fresh?: boolean;
  playing?: boolean;
  picture?: 'front' | 'covered' | 'back' | 'never';
}>();
defineEmits<{ play: []; reveal: [] }>();
const { t } = useI18n();
const paper = useLocalStorage('nd-study-paper', false, { writeDefaults: false });
const primer = useLocalStorage('nd-study-primer', true, { writeDefaults: false });
const primed = ref(false);
const level = useLocalStorage<WritingLevel>('nd-study-writing-level', 'standard', { writeDefaults: false });
const checkOrder = useLocalStorage('nd-study-writing-order', true, { writeDefaults: false });
type CellCorrection = Correction & {
  wrongHomophone?: { headword: string; gloss: string | null };
  wrongSimilar?: { character: string; meaning: string | null };
};
const checked = shallowRef<CellCorrection[]>([]);
const accepted = ref(new Set<number>());
const hinted = ref<Record<number, number>>({});
const lastCell = ref(0);
const settingsOpen = ref(false);
const contextual = useLocalStorage('nd-study-contextual', true, { writeDefaults: false });
const writing = computed(() => props.exercise.skill === 'writing');
const sentence = computed(() => props.scene?.segment.textJa);
const word = computed(() => !!props.exercise.parts);
const example = computed(() => writingPrompt(props.exercise, props.scene));
const cells = computed(() =>
  Array.from((contextual.value && example.value?.answer) || props.exercise.character, (character) => ({
    character,
    reference: word.value ? props.exercise.parts?.find((p) => p.character === character) : props.exercise,
  })),
);
const componentRows = computed(() => {
  const seen = new Set<string>();
  const rows: Array<{ character: string; parts: NonNullable<KanjiExercise['components']> }> = [];
  for (const { character, reference } of cells.value) {
    if (seen.has(character) || !reference?.components?.length) continue;
    seen.add(character);
    rows.push({ character, parts: reference.components });
  }
  return rows;
});
const similarRows = computed(() => {
  const own = new Set(Array.from(props.exercise.character));
  const seen = new Set<string>();
  const rows: Array<{ character: string; items: KanjiSimilarHint[] }> = [];
  for (const { character, reference } of cells.value) {
    if (seen.has(character) || !reference?.similar?.length) continue;
    seen.add(character);
    const items = reference.similar.filter((item) => !own.has(item.character));
    if (items.length) rows.push({ character, items });
  }
  return rows;
});
const homophones = computed(() => props.exercise.homophones ?? []);
const disambiguate = computed(
  () =>
    !props.revealed &&
    !inPrimer.value &&
    Boolean(contextual.value && example.value && homophones.value.length && meaning.value),
);
const contextualHint = computed(() => {
  const glyph = props.exercise.character;
  const tokens = sentence.value?.tokens ?? [];
  // Only attribute a reading to the character when its ruby is individually aligned.
  for (const token of tokens) {
    const ruby = token.f?.find((part) => part.t === glyph)?.r;
    if (ruby) return ruby;
    if (token.s === glyph && token.r && token.r !== glyph) return token.r;
  }
  return '';
});
const prompt = computed(() => sentence.value?.content.replaceAll(props.exercise.character, '□'));
const readings = computed(() => props.exercise.readings.map((r) => r.replaceAll('.', '')).join(' ・ '));
const meaning = computed(() => props.exercise.meanings.slice(0, 4).join(', '));

// Store ink only on this side of this review. FSRS receives the learner's grade.
interface DrawnStroke {
  cell: number;
  center: string;
  outline: string;
}
const lines = shallowRef<DrawnStroke[]>([]);
const canCheck = computed(
  () => writing.value && !paper.value && cells.value.some((cell) => cell.reference?.strokes.length),
);
const inPrimer = computed(
  () =>
    Boolean(
      props.fresh &&
        writing.value &&
        !props.revealed &&
        primer.value &&
        !primed.value &&
        cells.value.some((cell) => cell.reference?.strokes.length),
    ),
);
const ink = (i: number) => lines.value.filter((line) => line.cell === i);
function matchHomophone(cell: number, drawn: string[]) {
  if (!drawn.length) return undefined;
  for (const item of homophones.value) {
    if (item.diffIndex !== cell || !item.strokes?.length) continue;
    if (checkWriting(drawn, item.strokes, 'relaxed', { checkOrder: false }).kind === 'correct') {
      return { headword: item.headword, gloss: item.gloss };
    }
  }
  return undefined;
}
function matchSimilar(drawn: string[], candidates?: KanjiSimilarHint[]) {
  if (!drawn.length || !candidates?.length) return undefined;
  for (const item of candidates) {
    if (!item.strokes?.length) continue;
    if (checkWriting(drawn, item.strokes, 'relaxed', { checkOrder: false }).kind === 'correct') {
      return { character: item.character, meaning: item.meaning };
    }
  }
  return undefined;
}
function check(): CellCorrection[] {
  if (!canCheck.value || level.value === 'manual' || !lines.value.length) return [];
  return cells.value.map(({ character, reference }, i) => {
    if (accepted.value.has(i)) return { kind: 'correct' };
    const drawn = ink(i).map((line) => line.center);
    const result = checkWriting(drawn, reference?.strokes ?? [], level.value, {
      character,
      checkOrder: checkOrder.value,
    });
    if (result.kind === 'correct' || result.kind === 'manual') return result;
    const wrongHomophone = matchHomophone(i, drawn);
    if (wrongHomophone) return { ...result, wrongHomophone };
    const wrongSimilar = matchSimilar(drawn, reference?.similar);
    return wrongSimilar ? { ...result, wrongSimilar } : result;
  });
}
// Keep the sheet in place while a stroke is being drawn.
const corrections = computed<CellCorrection[]>(() => (props.revealed ? check() : checked.value));
const allPassed = computed(
  () =>
    !props.revealed &&
    !inPrimer.value &&
    checked.value.length > 0 &&
    corrections.value.some((c) => c.kind === 'correct') &&
    corrections.value.every((c) => c.kind === 'correct' || c.kind === 'manual'),
);
const hintTarget = computed(() => {
  const candidates = cells.value
    .map((cell, i) => ({ cell: i, drawn: ink(i).length, total: cell.reference?.strokes.length ?? 0 }))
    .filter((entry) => entry.total > 0 && entry.drawn < entry.total);
  if (!candidates.length) return null;
  return candidates.find((entry) => entry.cell === lastCell.value) ?? candidates[0] ?? null;
});
function hintPath(cell: number): string {
  const index = hinted.value[cell];
  if (props.revealed || index === undefined) return '';
  return cells.value[cell]?.reference?.strokes[index] ?? '';
}
function showNextHint() {
  const target = hintTarget.value;
  if (!target) return;
  hinted.value = { ...hinted.value, [target.cell]: target.drawn };
}
function clearHint(cell: number) {
  if (hinted.value[cell] === undefined) return;
  const next = { ...hinted.value };
  delete next[cell];
  hinted.value = next;
}
function marked(cell: number, index: number) {
  return !!corrections.value[cell]?.mistakes?.includes(index + 1);
}
function issueText(issue: WritingIssue) {
  const message = t(`study.kanji.check.${issue.kind}`, { ...issue });
  return 'looksLike' in issue && issue.looksLike
    ? t('study.kanji.check.looksLike', { message, character: issue.looksLike })
    : message;
}
function canRetryCell(cell: number) {
  const item = corrections.value[cell];
  return Boolean(
    !props.revealed && item && item.kind !== 'manual' && item.kind !== 'correct' && ink(cell).length,
  );
}
function retry(cell: number) {
  lines.value = lines.value.filter((line) => line.cell !== cell);
  accepted.value.delete(cell);
  clearHint(cell);
  checked.value = [];
}
function accept(cell: number) {
  accepted.value = new Set([...accepted.value, cell]);
  checked.value = checked.value.map((item, i) => (i === cell ? { kind: 'correct' } : item));
}
function undoStroke() {
  const removed = lines.value.at(-1);
  checked.value = [];
  lines.value = lines.value.slice(0, -1);
  if (removed) {
    accepted.value.delete(removed.cell);
    clearHint(removed.cell);
  }
}
function clearAll() {
  checked.value = [];
  lines.value = [];
  accepted.value = new Set();
  hinted.value = {};
}
let active: {
  pointerId: number;
  cell: number;
  box: DOMRect;
  path: SVGPathElement | null;
  points: InkSample[];
} | null = null;
function cancelActive() {
  active?.path?.setAttribute('d', '');
  active = null;
}
watch(
  () => [
    props.exercise.character,
    props.exercise.readings[0] ?? '',
    props.exercise.skill,
    cells.value.map((cell) => cell.character).join(''),
  ],
  () => {
    cancelActive();
    primed.value = false;
    lines.value = [];
    checked.value = [];
    accepted.value = new Set();
    hinted.value = {};
    lastCell.value = 0;
    settingsOpen.value = false;
  },
);
watch(level, (mode) => {
  if (mode !== 'manual') checkOrder.value = mode !== 'relaxed';
});
watch([paper, level, checkOrder, () => props.revealed], () => {
  cancelActive();
  checked.value = [];
  if (props.revealed) {
    hinted.value = {};
    settingsOpen.value = false;
  }
});
function sampleOf(event: PointerEvent, box: DOMRect): InkSample {
  const width = box.width || 109;
  const height = box.height || 109;
  return {
    x: ((event.clientX - box.left) * 109) / width,
    y: ((event.clientY - box.top) * 109) / height,
    t: event.timeStamp || performance.now(),
    p: event.pointerType === 'pen' && event.pressure > 0 ? event.pressure : 0,
  };
}
function begin(event: PointerEvent, cell: number) {
  if (props.revealed || active !== null || event.button !== 0) return;
  event.preventDefault();
  const svg = event.currentTarget as SVGSVGElement;
  svg.setPointerCapture?.(event.pointerId);
  const box = svg.getBoundingClientRect();
  const first = sampleOf(event, box);
  const path = svg.querySelector<SVGPathElement>('[data-live-ink]');
  active = { pointerId: event.pointerId, cell, box, path, points: [first] };
  lastCell.value = cell;
  accepted.value.delete(cell);
  clearHint(cell);
  if (checked.value.length) checked.value = [];
  path?.setAttribute('d', inkRibbon(active.points));
}
function move(event: PointerEvent) {
  if (!active || active.pointerId !== event.pointerId || props.revealed) return;
  const coalesced = event.getCoalescedEvents?.();
  const events = coalesced && coalesced.length > 0 ? coalesced : [event];
  let added = false;
  for (const e of events) {
    const pt = sampleOf(e, active.box);
    const prev = active.points.at(-1);
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 0.35) {
      active.points.push(pt);
      added = true;
    }
  }
  if (added) active.path?.setAttribute('d', inkRibbon(active.points));
}
function strokeLength(points: readonly InkSample[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a && b) total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return total;
}
function end(event: PointerEvent) {
  if (!active || active.pointerId !== event.pointerId) return;
  const current = active;
  active = null;
  current.path?.setAttribute('d', '');
  if (event.type === 'pointercancel' || props.revealed) return;
  if (event.type === 'pointerup') {
    const pt = sampleOf(event, current.box);
    const prev = current.points.at(-1);
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 0.35) current.points.push(pt);
  }
  // Ignore accidental micro-taps / pointer bounces that would otherwise register as phantom extra strokes.
  if (strokeLength(current.points) < 2.5) return;
  lines.value = [
    ...lines.value,
    { cell: current.cell, center: inkCenterline(current.points), outline: inkRibbon(current.points) },
  ];
  if (checked.value.length) checked.value = [];
}
</script>

<template>
  <div class="kanji-card" :class="{ 'is-drawing': writing && !paper && !revealed && !inPrimer }" data-testid="kanji-exercise">
    <div class="kanji-card__head">
      <strong>{{ t(`study.kanji.${exercise.skill}`) }}</strong>
      <span v-if="inPrimer" class="kanji-card__badge" data-testid="kanji-primer-badge">{{
        t('study.kanji.primer.badge')
      }}</span>
      <span v-if="exercise.level" lang="ja">漢検 {{ exercise.level }}</span>
      <button
        v-if="writing && !revealed"
        type="button"
        class="kanji-card__gear"
        data-testid="kanji-settings-toggle"
        :aria-expanded="settingsOpen"
        :aria-label="t('study.kanji.settings')"
        :title="t('study.kanji.settings')"
        @click="settingsOpen = !settingsOpen"
      >
        <UiBaseIcon :path="mdiCogOutline" :size="17" />
      </button>
    </div>
    <div v-if="writing && !revealed && settingsOpen" class="kanji-card__settings" data-testid="kanji-settings-panel">
      <div v-if="canCheck" class="kanji-card__level">
        <div class="kanji-card__level-row">
          <label
            >{{ t('study.kanji.check.label') }}
            <select v-model="level" class="nd-select" data-testid="kanji-check-level">
              <option v-for="mode in writingLevels" :key="mode" :value="mode">
                {{ t(`study.kanji.check.${mode}`) }}
              </option>
            </select>
          </label>
          <label v-if="level !== 'manual'" class="kanji-card__order-toggle"
            ><input v-model="checkOrder" type="checkbox" data-testid="kanji-check-order" />
            {{ t('study.kanji.check.orderToggle') }}</label
          >
        </div>
        <small v-if="level !== 'manual'">{{ t(`study.kanji.check.${level}Hint`) }}</small>
      </div>
      <div class="kanji-card__tools">
        <label
          ><input v-model="paper" type="checkbox" data-testid="kanji-paper" /> {{ t('study.kanji.paper') }}</label
        >
        <label v-if="scene && (!word || example)"
          ><input v-model="contextual" type="checkbox" /> {{ t('study.kanji.context') }}</label
        >
        <label v-if="fresh !== undefined"
          ><input v-model="primer" type="checkbox" data-testid="kanji-primer-toggle" />
          {{ t('study.kanji.primer.toggle') }}</label
        >
      </div>
    </div>
    <template v-if="!writing && !revealed">
      <strong class="kanji-card__glyph" lang="ja">{{ exercise.character }}</strong>
    </template>
    <template v-else>
      <div v-if="scene && (revealed || inPrimer || (contextual && (!word || example)))" class="kanji-card__scene">
        <p v-if="example" lang="ja" data-testid="writing-sentence">
          <template v-for="(chunk, i) in example.chunks" :key="i"
            ><strong v-if="i" class="kanji-card__target">{{
              revealed || inPrimer ? example.answer : example.cue
            }}</strong
            >{{ chunk }}</template
          >
        </p>
        <StudyCardPicture
          v-if="
            scene.segment.urls.imageUrl &&
            picture !== 'never' &&
            (revealed || inPrimer || (word && contextual) || picture === 'front' || picture === 'covered') &&
            !(word && revealed && writing && !paper && lines.length)
          "
          :card="{ scene, own: null }"
          :covered="!revealed && !inPrimer && picture === 'covered'"
          class="kanji-card__picture"
        />
        <p v-if="!example" lang="ja">{{ revealed || inPrimer ? sentence?.content : prompt }}</p>
        <button
          v-if="playing !== undefined && scene.segment.urls.audioUrl"
          type="button"
          class="nd-btn"
          @click="$emit('play')"
        >
          {{ t('ankiDeck.review.replay') }}
        </button>
      </div>
      <div v-if="disambiguate" class="kanji-card__disambiguate" data-testid="kanji-disambiguation">
        {{ meaning }}
      </div>
      <div v-if="revealed || inPrimer || !contextual || !example" class="kanji-card__hint">
        <strong v-if="word && (revealed || inPrimer)" lang="ja" class="kanji-card__result"
          >{{ exercise.character }} · {{ readings }}</strong
        >
        <strong v-if="word && !revealed && !inPrimer" lang="ja" class="kanji-card__target">{{ readings }}</strong>
        <strong>{{ meaning }}</strong>
        <p v-if="!word" lang="ja">
          {{ !revealed && !inPrimer && contextual && contextualHint ? contextualHint : readings }}
        </p>
      </div>
      <p v-if="inPrimer" class="kanji-card__primer-hint">{{ t('study.kanji.primer.hint') }}</p>
      <div
        v-if="revealed || inPrimer || !paper"
        class="kanji-card__sheets"
        :class="{ 'is-word': word, 'is-pair': revealed && writing && !paper && lines.length }"
      >
        <div
          v-for="({ character, reference }, cell) in cells"
          :key="cell"
          class="kanji-card__cell"
          :class="{ 'has-feedback': corrections[cell] }"
        >
          <div v-if="writing && !paper && !inPrimer && (!revealed || lines.length)" class="kanji-card__sheet">
            <svg
              role="img"
              viewBox="0 0 109 109"
              :class="{ 'is-active': !revealed }"
              :aria-label="t('study.kanji.draw')"
              data-testid="kanji-pad"
              @pointerdown.stop="begin($event, cell)"
              @pointermove="move"
              @pointerup="end"
              @pointercancel="end"
              @lostpointercapture="end"
            >
              <title>{{ t('study.kanji.draw') }}</title>
              <g class="kanji-card__grid" aria-hidden="true">
                <line x1="54.5" y1="2" x2="54.5" y2="107" />
                <line x1="2" y1="54.5" x2="107" y2="54.5" />
              </g>
              <path
                v-if="hintPath(cell)"
                :d="hintPath(cell)"
                class="kanji-card__ghost"
                data-testid="kanji-hint-stroke"
                fill="none"
                aria-hidden="true"
              />
              <path
                v-for="(line, i) in ink(cell)"
                :key="i"
                :d="line.outline"
                data-ink="stroke"
                :class="{ 'is-mistake': marked(cell, i) }"
                fill="currentColor"
              />
              <path data-live-ink fill="currentColor" />
            </svg>
          </div>
          <div v-if="corrections[cell]" class="kanji-card__feedback-wrap">
            <div
              class="kanji-card__feedback"
              data-testid="kanji-feedback"
              role="status"
              :data-result="corrections[cell].kind"
            >
              <template v-if="corrections[cell].wrongHomophone">
                <span data-testid="kanji-wrong-homophone">{{
                  corrections[cell].wrongHomophone.gloss
                    ? t('study.kanji.check.wrongHomophone', {
                        word: corrections[cell].wrongHomophone.headword,
                        gloss: corrections[cell].wrongHomophone.gloss,
                      })
                    : t('study.kanji.check.wrongHomophoneBare', {
                        word: corrections[cell].wrongHomophone.headword,
                      })
                }}</span>
              </template>
              <template v-else-if="corrections[cell].wrongSimilar">
                <span data-testid="kanji-wrong-similar">{{
                  corrections[cell].wrongSimilar.meaning
                    ? t('study.kanji.check.wrongHomophone', {
                        word: corrections[cell].wrongSimilar.character,
                        gloss: corrections[cell].wrongSimilar.meaning,
                      })
                    : t('study.kanji.check.wrongHomophoneBare', {
                        word: corrections[cell].wrongSimilar.character,
                      })
                }}</span>
              </template>
              <template v-else-if="corrections[cell].issues?.length">
                <span v-for="(issue, idx) in corrections[cell].issues.slice(0, 3)" :key="idx">{{
                  issueText(issue)
                }}</span>
              </template>
              <template v-else>{{ t(`study.kanji.check.${corrections[cell].kind}`, { ...corrections[cell] }) }}</template
              >{{ ' ' }}<button
                v-if="canRetryCell(cell)"
                type="button"
                class="kanji-card__retry"
                @click="retry(cell)"
              >
                {{ t('study.kanji.check.retry') }}
              </button>
            </div>
            <button
              v-if="canRetryCell(cell)"
              type="button"
              class="kanji-card__accept"
              data-testid="kanji-accept"
              @click="accept(cell)"
            >
              {{ t('study.kanji.check.accept') }}
            </button>
          </div>
          <div v-if="revealed || inPrimer" class="kanji-card__sheet">
            <KanjiStrokes
              v-if="reference?.strokes.length"
              :kanji="character"
              :strokes="reference.strokes"
              :numbers="reference.numbers"
              :mistakes="revealed ? corrections[cell]?.referenceMistakes : undefined"
              grid
            />
            <strong v-else class="kanji-card__glyph" lang="ja">{{ character }}</strong>
          </div>
        </div>
      </div>
      <p v-if="(revealed || inPrimer) && !word" lang="ja" class="kanji-card__result">
        {{ exercise.character }} · {{ exercise.strokeCount }}画
      </p>
      <div v-if="(revealed || inPrimer) && componentRows.length" class="kanji-card__meta" data-testid="kanji-components">
        <span class="kanji-card__meta-label">{{ t('study.kanji.componentsLabel') }}</span>
        <span v-for="row in componentRows" :key="row.character" class="kanji-card__meta-group">
          <strong v-if="componentRows.length > 1" lang="ja">{{ row.character }}</strong>
          <span v-for="(part, idx) in row.parts" :key="`${row.character}-${idx}`" class="kanji-card__chip">
            <span lang="ja">{{ part.character }}</span>
            <small v-if="part.meaning">{{ part.meaning }}</small>
          </span>
        </span>
      </div>
      <div v-if="(revealed || inPrimer) && similarRows.length" class="kanji-card__meta" data-testid="kanji-similar">
        <span class="kanji-card__meta-label">{{ t('study.kanji.similarLabel') }}</span>
        <span v-for="row in similarRows" :key="row.character" class="kanji-card__meta-group">
          <strong v-if="similarRows.length > 1" lang="ja">{{ row.character }}</strong>
          <span v-for="item in row.items" :key="`${row.character}-${item.character}`" class="kanji-card__chip">
            <span lang="ja">{{ item.character }}</span>
            <small v-if="item.meaning">{{ item.meaning }}</small>
          </span>
        </span>
      </div>
      <div v-if="revealed && homophones.length" class="kanji-card__meta" data-testid="kanji-homophones">
        <span class="kanji-card__meta-label">{{ t('study.kanji.homophonesLabel') }}</span>
        <span v-for="item in homophones" :key="item.headword" class="kanji-card__chip">
          <span lang="ja">{{ item.headword }}</span>
          <small v-if="item.gloss">{{ item.gloss }}</small>
        </span>
      </div>
      <template v-if="inPrimer">
        <button
          type="button"
          class="nd-btn-accent kanji-card__primer-start"
          data-testid="kanji-primer-start"
          @click="primed = true"
        >
          {{ t('study.kanji.primer.start') }}
        </button>
      </template>
      <template v-else-if="!revealed">
        <div v-if="!paper" class="kanji-card__tools">
          <button type="button" class="nd-btn" :disabled="!lines.length" @click="undoStroke">
            {{ t('study.review.undo') }}
          </button>
          <span>{{ lines.length }}</span>
          <button type="button" class="nd-btn" :disabled="!lines.length" @click="clearAll">
            {{ t('study.kanji.clear') }}
          </button>
          <button
            v-if="canCheck"
            type="button"
            class="nd-btn"
            data-testid="kanji-hint"
            :disabled="!hintTarget"
            @click="showNextHint"
          >
            {{ t('study.kanji.hintStroke') }}
          </button>
          <button
            v-if="canCheck && level !== 'manual'"
            type="button"
            class="nd-btn"
            data-testid="kanji-check"
            :disabled="!lines.length || checked.length > 0"
            @click="checked = check()"
          >
            {{ t('study.kanji.check.action') }}
          </button>
          <button
            v-if="allPassed"
            type="button"
            class="nd-btn-accent"
            data-testid="kanji-reveal-passed"
            @click="$emit('reveal')"
          >
            {{ t('study.review.showAnswer') }}
          </button>
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped>
.kanji-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 18px;
  text-align: center;
  cursor: default;
}
.kanji-card.is-drawing {
  /* Keep the pad anchored while feedback below it appears or clears. */
  justify-content: flex-start;
}
.kanji-card__head,
.kanji-card__tools {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  font-size: 14px;
  color: var(--ink-muted);
  flex-wrap: wrap;
}
.kanji-card__gear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  color: var(--ink-muted);
  background: transparent;
  cursor: pointer;
  transition:
    background-color 0.12s ease,
    color 0.12s ease;
}
.kanji-card__gear:hover,
.kanji-card__gear[aria-expanded='true'] {
  background: var(--surface-lift);
  color: var(--ink);
}
.kanji-card__settings {
  display: grid;
  gap: 10px;
  width: min(100%, 32rem);
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface-lift);
}
.kanji-card__badge {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  color: var(--study-new);
  background: color-mix(in srgb, var(--study-new) 15%, transparent);
}
.kanji-card__primer-hint {
  font-size: 14px;
  color: var(--ink-muted);
}
.kanji-card__primer-start {
  margin-top: 2px;
}
.kanji-card__scene,
.kanji-card__hint {
  display: grid;
  justify-items: center;
  gap: 6px;
  font-size: clamp(18px, 3vw, 23px);
  line-height: 1.45;
}
.kanji-card__picture {
  width: min(100%, 30dvh, 285px);
  border-radius: 9px;
}
.kanji-card__hint p {
  font-size: 17px;
  color: var(--ink-muted);
}
.kanji-card__target {
  color: var(--accent);
  font-weight: 700;
}
.kanji-card__sheets {
  flex-wrap: wrap;
  display: flex;
  justify-content: center;
  gap: 12px;
  width: 100%;
}
.kanji-card__cell {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 8px;
  width: min(100%, clamp(200px, 35dvh, 296px));
}
.is-word .kanji-card__cell {
  flex-direction: column;
  width: min(46%, clamp(148px, 27dvh, 232px));
}
.is-word.is-pair .kanji-card__cell {
  width: min(45%, clamp(132px, 19dvh, 180px));
}
.kanji-card__glyph {
  font-size: clamp(88px, 22vw, 145px);
  line-height: 1.3;
  font-weight: 400;
}
.is-word .kanji-card__glyph {
  font-size: clamp(50px, 11dvh, 110px);
}
.kanji-card__sheet {
  width: 100%;
  aspect-ratio: 1;
  display: grid;
  place-items: center;
}
.is-pair:not(.is-word) .kanji-card__cell {
  width: 100%;
}
.is-pair:not(.is-word) .kanji-card__sheet {
  width: min(100%, clamp(168px, 31dvh, 280px));
  max-width: 46%;
}
.kanji-card__sheet svg {
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface-lift);
  width: 100%;
  aspect-ratio: 1;
  display: block;
  transition: border-color 0.15s ease;
}
.kanji-card__grid line {
  stroke: color-mix(in srgb, var(--ink) 16%, transparent);
  stroke-width: 0.6;
  stroke-dasharray: 2 2.5;
}
.is-active {
  cursor:
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'%3E%3Ccircle cx='6' cy='6' r='3.2' fill='%23888' fill-opacity='.65' stroke='%23fff' stroke-width='1'/%3E%3C/svg%3E")
      6 6,
    crosshair;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}
.is-active:hover {
  border-color: color-mix(in srgb, var(--ink) 28%, transparent);
}
.kanji-card__result {
  font-size: 23px;
}
.kanji-card__level {
  display: grid;
  gap: 4px;
  font-size: 14px;
  color: var(--ink-muted);
}
.kanji-card__level-row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  flex-wrap: wrap;
}
.kanji-card__level label {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex-wrap: wrap;
}
.kanji-card__order-toggle {
  cursor: pointer;
}
.kanji-card__level select {
  width: auto;
  font-size: inherit;
}
.kanji-card__cell.has-feedback {
  flex-wrap: wrap;
  align-self: flex-start;
}
.kanji-card__feedback-wrap {
  display: grid;
  justify-items: center;
  gap: 4px;
  width: 100%;
}
.is-pair .kanji-card__feedback-wrap {
  order: 1;
}
.kanji-card__feedback {
  display: grid;
  gap: 4px;
  width: 100%;
  color: var(--danger);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.35;
}
.kanji-card__feedback[data-result='manual'] {
  color: var(--ink-muted);
  font-weight: 400;
}
.kanji-card__feedback[data-result='correct'] {
  color: var(--study-due);
}
.kanji-card__retry,
.kanji-card__accept {
  color: var(--ink);
  font-size: 13px;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}
.kanji-card__accept {
  color: var(--ink-muted);
}
.kanji-card__accept:hover {
  color: var(--ink);
}
.kanji-card__ghost {
  stroke: color-mix(in srgb, var(--accent) 55%, transparent);
  stroke-width: 4.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-dasharray: 5 5;
  pointer-events: none;
}
.kanji-card__disambiguate {
  padding: 4px 12px;
  border-radius: 999px;
  font-size: 14px;
  font-weight: 500;
  color: var(--ink-muted);
  background: var(--surface-lift);
}
.kanji-card__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 6px;
  max-width: 42rem;
  font-size: 13px;
  color: var(--ink-muted);
}
.kanji-card__meta-label {
  font-weight: 600;
}
.kanji-card__meta-group {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}
.kanji-card__chip {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--surface-lift);
  color: var(--ink);
}
.kanji-card__chip small {
  color: var(--ink-muted);
  font-size: 12px;
}
.is-mistake {
  fill: var(--danger);
}
.kanji-card__tools label {
  display: flex;
  gap: 6px;
  align-items: center;
  cursor: pointer;
}
</style>
