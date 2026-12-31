<script setup lang="ts">
import type { ModelReport } from '@brigadasos/nadeshiko-shared/saidWords';

const props = defineProps<{ report: ModelReport }>();
const { locale } = useI18n();
const es = computed(() => locale.value.startsWith('es'));
const reviewOnly = ref(false);
const limit = ref(30);
const flagged = computed(() => props.report.changes.filter((row) => row.reviewed > 0));
const visible = computed(() => reviewOnly.value ? flagged.value : props.report.changes);
const label = (id: number | null) => id === null ? (es.value ? 'Sin entrada' : 'No entry') : props.report.labels[id] || '#' + id;
const kind = (id: number) => (es.value ? ['Lectura', '', 'Escritura', 'Reconocimiento', 'Tarjeta'] : ['Reading', '', 'Writing', 'Recognition', 'Card'])[id];
const state = computed(() => ({
  preview: es.value ? 'Vista previa' : 'Preview',
  indexing: es.value ? 'Actualizando índice' : 'Indexing',
  active: es.value ? 'Aplicado' : 'Applied',
})[props.report.status]);
</script>

<template>
  <details class="nd-study-box model-report" data-testid="model-report">
    <summary>
      <strong>{{ state }} · {{ report.version.toUpperCase() }}</strong>
      <span>{{ report.changes.length }} {{ es ? 'cambios' : 'changes' }} · {{ flagged.length }} {{ es ? 'para revisar' : 'to check' }}</span>
    </summary>
    <p>#{{ report.id }} · {{ report.previous.join(', ') || '—' }} → {{ report.version }} · {{ report.manual }} {{ es ? 'decisiones manuales protegidas' : 'protected manual choices' }}</p>
    <p>{{ es ? 'Cada fila cuenta tarjetas potencialmente afectadas por una aparición. Una tarjeta puede repetirse. Las repasadas conservan su identidad e historial. Las personales pueden estar en ambas categorías.' : 'Counts are per occurrence. A card can appear more than once. Reviewed cards keep their identity and history. Personal cards can overlap either group.' }}</p>
    <label v-if="flagged.length"><input v-model="reviewOnly" type="checkbox" /> {{ es ? 'Solo cambios con tarjetas repasadas' : 'Only changes involving reviewed cards' }}</label>
    <article v-for="row in visible.slice(0, limit)" :key="row.segmentId + '-' + row.start">
      <b lang="ja">{{ row.surface }}</b> · #{{ row.segmentId }} · {{ row.start }}
      <p>{{ label(row.before) }} → {{ label(row.after) }}</p>
      <strong v-if="row.reviewed">{{ es ? 'Revisar' : 'Check' }} · </strong>
      {{ row.reviewed }} {{ es ? 'repasadas' : 'reviewed' }} · {{ row.saved }} {{ es ? 'sin repasar' : 'unreviewed' }} · {{ row.personal }} {{ es ? 'personales' : 'personal' }}
      <ul v-if="row.cards?.length">
        <li v-for="card in row.cards" :key="card.id">
          #{{ card.id }} · {{ card.reading }} · {{ kind(card.kind) }}
          <strong v-if="card.reviewed"> · {{ es ? 'Repasada' : 'Reviewed' }}</strong>
          <span v-if="card.personal"> · Personal</span>
        </li>
      </ul>
    </article>
    <button v-if="visible.length > limit" type="button" class="nd-btn nd-study-btn" @click="limit += 30">{{ es ? 'Ver más' : 'Show more' }}</button>
  </details>
</template>

<style scoped>
.model-report { padding: 16px 20px; margin-block: 12px; font-size: 14px; overflow-wrap: anywhere; }
summary { cursor: pointer; }
summary span { margin-inline-start: 12px; }
p { margin-block: 8px; color: var(--ink-muted); }
article { border-top: 1px solid var(--line); margin-top: 12px; padding-top: 12px; }
button { margin-top: 12px; }
</style>
