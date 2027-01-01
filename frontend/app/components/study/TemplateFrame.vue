<script setup lang="ts">
import type { CardTemplateId } from '#shared/utils/cardTemplates';
import type { CardDrag } from '~/utils/cardDrag';
import type { CardSide } from '~/utils/cardFrame';
import type { StudyCard, StudyOptions } from '~/utils/study';
import { asksWith } from '~/utils/studyNoteType';
import { ankiFields, type CardTemplate, templateFields, templateSide } from '~/utils/studyTemplate';
import CardFrame from './CardFrame.vue';

/** A card drawn by a community template. */
const props = defineProps<{
  template: CardTemplateId;
  card: StudyCard;
  idle?: boolean;
  revealed: boolean;
  front: StudyOptions['front'];
  hideTranslation: boolean;
  dictionaries?: StudyOptions['dictionaries'];
  dark: boolean;
  label: string;
  ahead?: readonly string[];
  keys?: readonly string[];
  drag?: Pick<CardDrag, 'touch' | 'mouse'>;
  zoom?: number;
  /** As on a phone, wherever it is. */
  phone?: boolean;
}>();
const emit = defineEmits<{
  ready: [];
  shown: [];
  failed: [reason: 'text' | 'slow' | 'broken'];
  reveal: [];
  play: [url: string];
  key: [pressed: KeyboardEventInit];
  answer: [side: 'left' | 'right'];
}>();

const { folder, load } = useCardTemplates();
const { faceContext, cardTags } = useStudyFace();
const { theirPages } = useCardDictionaries(
  () => props.card,
  () => ({ dictionaries: props.dictionaries ?? null }),
);
const frame = ref<InstanceType<typeof CardFrame> | null>(null);
const text = shallowRef<CardTemplate | null>(null);

const side = computed<CardSide & { sounds: string[] }>(() => {
  const { card, revealed, front } = props;
  const context = faceContext(props.hideTranslation);
  const fields = templateFields(
    props.template,
    card,
    context,
    asksWith(front, card.ambiguous),
    (file) => file.url,
    // They can come while the front is in sight, which would be drawn again for nothing.
    revealed ? theirPages.value : [],
  );
  for (const [name, value] of ankiFields(card.key, cardTags(card))) fields.set(name, value);
  const drawn = text.value
    ? templateSide(props.template, text.value, fields, revealed, context.t)
    : { html: null, sounds: [] };
  return { ...drawn, bodyClass: 'card card1', back: revealed };
});

function play(_side: 'q' | 'a', index: number) {
  const sound = side.value.sounds[index];
  if (sound) emit('play', sound);
}

async function loadText(id: CardTemplateId) {
  text.value = null;
  try {
    const loaded = await load(id);
    if (props.template === id) text.value = loaded;
  } catch {
    if (props.template === id) emit('failed', 'text');
  }
}
watch(() => props.template, loadText);
onMounted(() => void loadText(props.template));

defineExpose({
  focus: () => frame.value?.focus(),
  press: (pressed: KeyboardEventInit) => frame.value?.press(pressed),
});
</script>

<template>
  <CardFrame
    ref="frame"
    :src="`${folder(template)}card.html`"
    :side="side"
    :dark="dark"
    :storage-key="`nd-card-template:${template}`"
    :label="label"
    :ahead="ahead"
    :keys="keys"
    :drag="drag"
    :zoom="zoom"
    :phone="phone"
    :idle="idle"
    @ready="emit('ready')"
    @shown="emit('shown')"
    @failed="(reason) => emit('failed', reason)"
    @reveal="emit('reveal')"
    @play="play"
    @key="(pressed) => emit('key', pressed)"
    @answer="(to) => emit('answer', to)"
  />
</template>
