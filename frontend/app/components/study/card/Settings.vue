<script setup lang="ts">
import { mdiChevronRight, mdiContentCopy, mdiPencilOutline, mdiPlus, mdiTrashCanOutline } from '@mdi/js';
import { PROFILE_LIMITS } from '@brigadasos/nadeshiko-shared/studyApi';
import type { CardProfiles } from '~/composables/useCardProfiles';
import { OUR_DESIGN } from '~/composables/useStudyChoices';
import type { StudyCard } from '~/utils/study';
import { CARD_PARTS, type CardPart } from '~/utils/studyCardParts';

/** How the cards are: which profile they go by, and each thing that it says, in a page of its own. Everything is saved as
 * soon as it changes. */
const props = defineProps<{
  profiles: CardProfiles;
  /** One of their cards, for what is better seen. */
  card: StudyCard | null;
  /** These cards are in no deck, and go by the usual one. */
  fixed?: boolean;
  /** The answer is still to be shown, and what is chosen for it is not in sight. */
  unseen?: boolean;
  /** A review goes on beside it, and nothing here leads out of there. */
  stays?: boolean;
}>();
const emit = defineEmits<{
  /** They write a name, or no longer do: Escape leaves it as it was. */
  writing: [isOn: boolean];
}>();
/** The page that is open, or null with all of them to choose from. */
const page = defineModel<CardPart | null>('page', { required: true });

const { t, locale } = useI18n();
const choices = useStudyChoices();
const { done: sceneNow } = useSceneChoices();
const { all, chosen, profile, name, users, theirs, now, change, canAdd, add, duplicate, rename, remove } = props.profiles;

const nameIn = <T,>(list: ReadonlyArray<{ value: T; label: string }>, value: T) => list.find((one) => one.value === value)?.label;
/** What each page has now. */
const values = computed((): Record<CardPart, string | undefined> => {
  const { options } = now.value;
  const { designs, fronts, ourFronts, pictures, backSounds } = choices;
  const design = nameIn(designs.value, options.template);
  const isOurs = !design || options.template === OUR_DESIGN;
  const front = isOurs && options.front !== 'sentence' ? 'both' : options.front;
  const said = [
    [options.hideTranslation, 'study.settings.hideTranslation'],
    [isOurs && options.pitch, 'tokenTooltip.pitchAccent'],
    [isOurs && options.rank, 'study.settings.rank'],
    [isOurs && options.kanji, 'study.settings.kanji'],
    [isOurs && options.standing, 'study.settings.standing'],
  ] as const;
  return {
    look: design ?? nameIn(designs.value, OUR_DESIGN),
    front: nameIn(isOurs ? ourFronts.value : fronts.value, front),
    scene: isOurs ? nameIn(pictures.value, options.picture) : nameIn(choices.scenes.value, sceneNow(options.scenes)),
    answer: said.flatMap(([isOn, key]) => (isOn ? t(key) : [])).join(', ') || t('study.card.onlyBasics'),
    sound: nameIn(backSounds.value, options.backSound),
  };
});

const MOST_NAMED = 3;
/** The decks that change with it, by their names and what goes between them. Null while nobody knows. */
const usedBy = computed(() => {
  if (!users.value) return null;
  const names = users.value.map((deck) => deck.name);
  const more = names.length - MOST_NAMED;
  const said = more > 0 ? [...names.slice(0, MOST_NAMED), t('study.card.andMore', { count: more }, more)] : names;
  let at = 0;
  return new Intl.ListFormat(locale.value).formatToParts(said).map(({ type, value }) => ({
    value,
    isName: type === 'element' && at++ < MOST_NAMED,
  }));
});
const usedText = computed(() => {
  const count = users.value?.length ?? 0;
  if (count === 0) return 'study.card.usedByNone';
  return count === 1 ? 'study.card.usedByOne' : 'study.card.usedBy';
});

/** The name that is being written, for a new one or for this one. */
const writing = ref<'new' | 'rename' | null>(null);
const typed = ref('');
const field = useTemplateRef<HTMLInputElement>('field');
async function write(what: 'new' | 'rename') {
  typed.value = what === 'rename' ? name.value : '';
  writing.value = what;
  await nextTick();
  field.value?.focus({ preventScroll: true });
  field.value?.select();
}
function done() {
  if (!typed.value.trim()) return;
  if (writing.value === 'new') void add(typed.value);
  else rename(typed.value);
  writing.value = null;
}
watch([chosen, page], () => {
  writing.value = null;
});
const root = useTemplateRef<HTMLElement>('root');
watch(writing, async (now) => {
  emit('writing', now !== null);
  if (now) return;
  await nextTick();
  // The field is gone with what was typed in it, and the keyboard goes on from the profile.
  if (document.activeElement !== document.body) return;
  root.value?.querySelector<HTMLElement>('.card-profile .nd-study-select')?.focus({ preventScroll: true });
});
onBeforeUnmount(() => writing.value && emit('writing', false));

/** Back with all of them, the keyboard goes on from the one that was open. */
watch(page, async (now, before) => {
  if (now || !before) return;
  await nextTick();
  root.value?.querySelector<HTMLElement>(`[data-part="${before}"]`)?.focus({ preventScroll: true });
});

defineExpose({
  /** Leaves the name as it was. False when none was being written. */
  cancel() {
    const was = writing.value !== null;
    writing.value = null;
    return was;
  },
});
</script>

<template>
  <div ref="root" class="card-settings" :class="{ 'is-home': !page }">
    <template v-if="!page">
      <section class="card-profile">
        <h3 class="card-settings__head">{{ t('study.card.profile') }}</h3>
        <div class="card-profile__row">
          <StudySelect v-model="chosen" :options="all" :name="t('study.card.profile')" align="start" :disabled="fixed" class="card-profile__now" test-id="study-profile" />
          <button v-if="!fixed" type="button" class="card-profile__button" :disabled="!canAdd" :aria-label="t('study.card.addProfile')" :title="t('study.card.addProfile')" :aria-expanded="writing === 'new'" data-testid="study-profile-add" @click="write('new')">
            <UiBaseIcon :path="mdiPlus" w="w-[18px]" h="h-[18px]" :size="18" /><span class="card-profile__label">{{ t('study.card.add') }}</span>
          </button>
          <StudyMoreMenu v-if="!fixed" id="nd-study-profile" :label="t('study.card.manageProfile')" button-class="card-profile__button" width="min-w-52" test-id="study-profile-manage">
            <template #button><UiBaseIcon :path="mdiPencilOutline" w="w-[17px]" h="h-[17px]" :size="17" /><span class="card-profile__label">{{ t('study.card.manage') }}</span></template>
            <StudyMenuItem v-if="profile" :icon="mdiPencilOutline" :text="t('study.decks.rename')" data-testid="study-profile-rename" @click="write('rename')" />
            <StudyMenuItem :icon="mdiContentCopy" :text="t('study.card.duplicate')" :disabled="!canAdd || undefined" data-testid="study-profile-copy" @click="duplicate" />
            <StudyMenuItem v-if="profile" :icon="mdiTrashCanOutline" :text="t('study.card.remove')" danger data-testid="study-profile-remove" @click="remove" />
          </StudyMoreMenu>
        </div>
        <form v-if="writing" class="card-profile__form" data-testid="study-profile-form" @submit.prevent="done">
          <label>
            {{ t(writing === 'new' ? 'study.card.new' : 'study.decks.rename') }}
            <input ref="field" v-model="typed" class="nd-input" :maxlength="PROFILE_LIMITS.name" :placeholder="t('study.card.example')" autocomplete="off" data-testid="study-profile-name" @keydown.esc="writing = null" />
          </label>
          <p v-if="writing === 'new'">{{ theirs ? t('study.card.copyFor', { name, deck: theirs.name }) : t('study.card.copyOf', { name }) }}</p>
          <div>
            <button type="button" class="nd-btn nd-study-btn" @click="writing = null">{{ t('study.edit.cancel') }}</button>
            <button type="submit" class="nd-btn-accent" :disabled="!typed.trim()" data-testid="study-profile-done">{{ t(writing === 'new' ? 'study.card.create' : 'study.edit.save') }}</button>
          </div>
        </form>
        <i18n-t v-else-if="usedBy" :keypath="usedText" tag="p" scope="global" class="card-profile__used" data-testid="study-profile-used">
          <template #decks><template v-for="({ value, isName }, i) in usedBy" :key="i"><b v-if="isName">{{ value }}</b><template v-else>{{ value }}</template></template></template>
        </i18n-t>
      </section>
      <section class="card-parts">
        <h3 class="card-settings__head">{{ t('study.settings.title') }}</h3>
        <button v-for="{ id, icon, name: key } in CARD_PARTS" :key="id" type="button" class="card-part" :data-part="id" :data-testid="`study-card-${id}`" @click="page = id">
          <UiBaseIcon :path="icon" w="w-5" h="h-5" :size="20" class="card-part__icon" />
          <span class="card-part__name">{{ t(key) }}</span>
          <span v-if="values[id]" class="card-part__value">{{ values[id] }}</span>
          <UiBaseIcon :path="mdiChevronRight" w="w-[18px]" h="h-[18px]" :size="18" class="card-part__more" />
        </button>
      </section>
    </template>
    <StudyCardLook v-else-if="page === 'look'" :settings="now" @save="change" />
    <StudyCardFront v-else-if="page === 'front'" :settings="now" @save="change" />
    <StudyCardScene v-else-if="page === 'scene'" :settings="now" :card="card" @save="change" />
    <template v-else-if="page === 'answer'">
      <p v-if="unseen" class="card-settings__note" data-testid="study-card-unseen">{{ t('study.card.unseen') }}</p>
      <StudyCardAnswer :settings="now" :stays="stays" @save="change" />
    </template>
    <StudyCardSound v-else :settings="now" @save="change" />
  </div>
</template>

<style scoped>
.card-settings__head {
  margin-bottom: 8px;
  padding-inline: 2px;
  font-size: 13px;
  font-weight: 600;
  line-height: 20px;
  color: var(--ink-muted);
}

.card-settings__note {
  margin-bottom: 6px;
  font-size: 13px;
  line-height: 1.4;
  color: var(--ink-muted);
}

.card-profile {
  margin-bottom: 14px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--study-line);
}

.card-profile__row {
  display: flex;
  gap: 8px;
}

.card-profile__row > :first-child {
  min-width: 0;
  flex: 1;
}

.card-profile :deep(.nd-study-select) {
  width: 100%;
  height: 38px;
  padding-inline: 12px 8px;
  border: 0;
  border-radius: 10px;
  background: color-mix(in srgb, var(--ink) 8%, transparent);
  font-size: 14.5px;
  font-weight: 500;
  color: var(--ink);
}

.card-profile :deep(.card-profile__button) {
  display: inline-flex;
  height: 38px;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding-inline: 11px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--ink) 8%, transparent);
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  color: var(--ink);
}

.card-profile :deep(:is(.nd-study-select, .card-profile__button):hover:not(:disabled)) {
  background: color-mix(in srgb, var(--ink) 13%, transparent);
}

.card-profile :deep(.card-profile__button:disabled) {
  opacity: 0.4;
}

.card-profile__used {
  margin: 8px 2px 0;
  font-size: 13px;
  line-height: 1.4;
  color: var(--ink-muted);
  overflow-wrap: anywhere;
}

.card-profile__used b {
  font-weight: 600;
  color: var(--ink);
}

.card-profile__form {
  display: grid;
  gap: 10px;
  margin-top: 10px;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: 12px;
}

.card-profile__form label {
  display: grid;
  gap: 6px;
  font-size: 13px;
  font-weight: 500;
}

.card-profile__form p {
  font-size: 13px;
  line-height: 1.4;
  color: var(--ink-muted);
}

.card-profile__form > div {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.card-profile__form button {
  height: 36px;
  border-radius: 8px;
  font-size: 14px;
}

.card-parts {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}

.card-parts > h3 {
  margin-bottom: 0;
}

.card-part {
  display: flex;
  width: 100%;
  min-height: 42px;
  align-items: center;
  gap: 12px;
  padding-inline: 12px 8px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--ink) 5%, transparent);
  font-size: 14.5px;
  font-weight: 500;
  text-align: start;
  color: var(--ink);
}

.card-part:hover {
  background: color-mix(in srgb, var(--ink) 10%, transparent);
}

.card-part:focus-visible {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: 1px;
}

.card-part__icon,
.card-part__more {
  flex-shrink: 0;
  color: var(--ink-muted);
}

.card-part__name {
  flex: 1 0 auto;
}

.card-part__value {
  min-width: 0;
  overflow: hidden;
  font-size: 13px;
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ink-muted);
}

.card-settings :deep(.card-choice) {
  padding-block: 2px 12px;
}

.card-settings :deep(.card-choice h3) {
  margin-bottom: 8px;
  font-size: 15px;
  font-weight: 500;
  line-height: 22px;
}

@media (max-width: 760px), (max-height: 480px) {
  /* Their icon says enough, and all of it stays on one line. */
  .card-profile :deep(.card-profile__button) {
    width: 44px;
    padding: 0;
  }

  .card-profile__label {
    display: none;
  }

  .card-profile :deep(:is(.nd-study-select, .card-profile__button)) {
    height: 44px;
  }

  .card-parts {
    gap: 6px;
  }

  .card-part {
    min-height: 44px;
  }

  .is-home .card-profile + .card-parts > h3 {
    display: none;
  }
}
</style>
