<script setup lang="ts" generic="T extends string | number">
/** One of the usual ones or, after the last of them, another that is typed. */
const props = defineProps<{
  name: string;
  options: ReadonlyArray<{ value: T; label: string; about?: string }>;
  /** What is typed, as one of them. Null when it cannot be. */
  read: (typed: string) => T | null;
  /** What it is counted in. */
  unit?: string;
  testId?: string;
}>();
const model = defineModel<T>({ required: true });

const { t } = useI18n();
const OTHER = 'other' as T;
const all = computed(() => [...props.options, { value: OTHER, label: t('study.settings.other') }]);
const chosen = computed({
  get: () => model.value,
  set: (value) => {
    if (value === OTHER) void begin();
    else model.value = value;
  },
});

const place = useTemplateRef<HTMLElement>('place');
const field = useTemplateRef<HTMLInputElement>('field');
/** One of them can have a name among numbers, and that is not typed. */
const isText = computed(() => props.options.every(({ value }) => typeof value === 'string'));
/** Null while they choose from the menu. */
const typed = ref<string | null>(null);
const isWrong = ref(false);

async function begin() {
  typed.value = !isText.value && typeof model.value === 'string' ? '' : String(model.value);
  isWrong.value = false;
  await nextTick();
  field.value?.focus();
  field.value?.select();
}
function commit() {
  if (typed.value === null) return;
  const value = props.read(typed.value);
  isWrong.value = value === null;
  if (value === null) return;
  if (value !== model.value) model.value = value;
  typed.value = null;
}
async function enter() {
  commit();
  if (typed.value !== null) return;
  await nextTick();
  place.value?.querySelector('button')?.focus();
}
</script>

<template>
  <div ref="place" class="select-other">
    <label v-if="typed !== null" class="select-other__field" :class="{ 'is-wrong': isWrong }">
      <input
        ref="field"
        v-model="typed"
        :class="{ 'is-text': isText }"
        :inputmode="isText ? 'text' : 'numeric'"
        autocomplete="off"
        maxlength="40"
        :aria-label="name"
        :aria-invalid="isWrong"
        :data-testid="testId ? `${testId}-other` : undefined"
        @input="isWrong = false"
        @change="commit"
        @keydown.enter.prevent="enter"
        @blur="typed = null"
      />
      {{ unit }}
    </label>
    <StudySelect v-else v-model="chosen" :options="all" :name="name" :test-id="testId" />
  </div>
</template>

<style scoped>
.select-other {
  min-width: 0;
}

.select-other__field {
  display: flex;
  height: 36px;
  align-items: center;
  gap: 8px;
  padding-inline: 12px;
  border: 1px solid var(--input-focus-ring);
  border-radius: 8px;
  background: var(--surface);
  font-size: 14px;
  color: var(--ink-muted);
  cursor: text;
}

.select-other__field.is-wrong {
  border-color: var(--danger);
}

.select-other__field input {
  width: 48px;
  border: 0;
  background: none;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-align: end;
  color: var(--ink);
}

.select-other__field .is-text {
  width: 92px;
}

.select-other__field input:focus {
  outline: none;
}

/* Any smaller and the iPhone zooms in. */
@media (max-width: 640px) {
  .select-other__field {
    font-size: 15px;
  }

  .select-other__field input {
    font-size: 16px;
    font-weight: 500;
  }
}
</style>
