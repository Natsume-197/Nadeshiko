<script setup lang="ts">
import { type Hsv, hexToHsv, hsvToHex } from '~/utils/hsv';

/** A colour of the theme: its name and, once opened, where to choose it, as in the settings of the book reader. */
const props = defineProps<{ label: string }>();
const color = defineModel<string>({ required: true });
const open = defineModel<boolean>('open', { default: false });

const { t } = useI18n();
const id = useId();

const root = useTemplateRef<HTMLElement>('root');
watch(
  open,
  (now) => {
    if (now) root.value?.scrollIntoView?.({ block: 'nearest' });
  },
  { flush: 'post' },
);

/** Kept apart from the colour, for a grey has no hue to go back to. */
const at = ref<Hsv>(hexToHsv(color.value));
const typed = ref(color.value);
watch(color, (now) => {
  if (hsvToHex(at.value) !== now) at.value = hexToHsv(now);
  if (typed.value.toLowerCase() !== now) typed.value = now;
});

const part = (value: number) => Math.min(1, Math.max(0, value));
function choose(next: Partial<Hsv>) {
  at.value = { ...at.value, ...next };
  color.value = hsvToHex(at.value);
}
function type(value: string) {
  typed.value = value;
  const hex = value.trim().replace(/^#?/, '#').toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(hex)) color.value = hex;
}

const follow = (to: (event: PointerEvent, box: DOMRect) => Partial<Hsv>) => (event: PointerEvent) => {
  const place = event.currentTarget as HTMLElement;
  if (event.type === 'pointerdown') {
    if (event.button !== 0) return;
    place.setPointerCapture(event.pointerId);
  } else if (!place.hasPointerCapture(event.pointerId)) return;
  choose(to(event, place.getBoundingClientRect()));
};
const followShade = follow((event, box) => ({
  s: part((event.clientX - box.left) / box.width),
  v: 1 - part((event.clientY - box.top) / box.height),
}));
const followHue = follow((event, box) => ({ h: part((event.clientX - box.left) / box.width) * 360 }));

const STEPS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, 1],
  ArrowDown: [0, -1],
};
function step(event: KeyboardEvent, of: 'shade' | 'hue') {
  const steps = STEPS[event.key];
  if (!steps) return;
  event.preventDefault();
  const [x, y] = steps;
  const size = event.shiftKey ? 5 : 1;
  if (of === 'hue') choose({ h: Math.min(360, Math.max(0, at.value.h + (x + y) * size * 2)) });
  else choose({ s: part(at.value.s + x * size * 0.02), v: part(at.value.v + y * size * 0.02) });
}
const percent = (value: number) => `${Math.round(value * 100)} %`;
</script>

<template>
  <div ref="root" class="color-field">
    <button type="button" class="color-field__name" :aria-expanded="open" :aria-controls="id" @click="open = !open">
      <span>{{ props.label }}</span>
      <code>{{ color }}</code>
      <i :style="{ background: color }" aria-hidden="true" />
    </button>
    <div v-if="open" :id="id" class="color-field__choose">
      <div
        class="color-field__shade"
        role="slider"
        tabindex="0"
        :aria-label="`${props.label}: ${t('accountSettings.themes.shade')}`"
        aria-valuemin="0"
        aria-valuemax="100"
        :aria-valuenow="Math.round(at.s * 100)"
        :aria-valuetext="`${percent(at.s)}, ${percent(at.v)}`"
        :style="{ '--hue': at.h, '--x': at.s, '--y': 1 - at.v }"
        data-testid="color-shade"
        @pointerdown="followShade"
        @pointermove="followShade"
        @keydown="step($event, 'shade')"
      >
        <i :style="{ background: color }" aria-hidden="true" />
      </div>
      <div
        class="color-field__hue"
        role="slider"
        tabindex="0"
        :aria-label="`${props.label}: ${t('accountSettings.themes.hue')}`"
        aria-valuemin="0"
        aria-valuemax="360"
        :aria-valuenow="Math.round(at.h)"
        :style="{ '--hue': at.h, '--x': at.h / 360 }"
        data-testid="color-hue"
        @pointerdown="followHue"
        @pointermove="followHue"
        @keydown="step($event, 'hue')"
      >
        <i aria-hidden="true" />
      </div>
      <label class="color-field__code">
        <span>HEX</span>
        <input
          :value="typed"
          :aria-label="`${props.label}: HEX`"
          maxlength="7"
          spellcheck="false"
          autocomplete="off"
          autocapitalize="off"
          data-testid="color-code"
          @input="type(($event.target as HTMLInputElement).value)"
          @blur="typed = color"
        />
      </label>
    </div>
  </div>
</template>

<style scoped>
.color-field {
  overflow: hidden;
  border-radius: 10px;
  background: color-mix(in srgb, var(--ink) 6%, transparent);
}

.color-field__name {
  display: flex;
  width: 100%;
  min-height: 44px;
  align-items: center;
  gap: 10px;
  padding-inline: 12px;
  font-size: 14px;
  text-align: start;
  color: var(--ink);
  cursor: pointer;
}

.color-field__name:hover {
  background: color-mix(in srgb, var(--ink) 4%, transparent);
}

.color-field__name:focus-visible {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: -2px;
}

.color-field__name span {
  flex: 1;
}

.color-field__name code {
  font-size: 12px;
  color: var(--ink-muted);
}

.color-field__name i {
  width: 26px;
  height: 26px;
  border: 1px solid color-mix(in srgb, var(--ink) 30%, transparent);
  border-radius: 50%;
}

.color-field__choose {
  display: grid;
  gap: 12px;
  padding: 4px 12px 12px;
}

.color-field__shade,
.color-field__hue {
  position: relative;
  touch-action: none;
}

.color-field__shade {
  height: 120px;
  border-radius: 8px;
  background:
    linear-gradient(to top, #000, transparent),
    linear-gradient(to right, #fff, transparent),
    hsl(var(--hue) 100% 50%);
  cursor: crosshair;
}

.color-field__hue {
  height: 24px;
  border-radius: 12px;
  background: linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00) center / 100% 10px no-repeat;
  cursor: pointer;
}

.color-field__shade:focus-visible,
.color-field__hue:focus-visible {
  outline: 2px solid var(--ink);
  outline-offset: 2px;
}

.color-field__shade i,
.color-field__hue i {
  --size: 16px;

  position: absolute;
  top: calc(var(--y, 0.5) * (100% - var(--size)));
  left: calc(var(--x) * (100% - var(--size)));
  width: var(--size);
  height: var(--size);
  border: 2px solid #fff;
  border-radius: 50%;
  box-shadow: 0 0 0 1px rgb(0 0 0 / 0.4);
  pointer-events: none;
}

.color-field__hue i {
  background: hsl(var(--hue) 100% 50%);
}

.color-field__code {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 11px;
  font-weight: 600;
  color: var(--ink-muted);
}

.color-field__code input {
  width: 7.5rem;
  height: 34px;
  padding-inline: 10px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--ink) 8%, transparent);
  font-family: monospace;
  /* Smaller, a phone would zoom in on it. */
  font-size: 16px;
  font-weight: 400;
  color: var(--ink);
}

.color-field__code input:focus-visible {
  outline: 2px solid var(--input-focus-ring);
}
</style>
