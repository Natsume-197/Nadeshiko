<script setup lang="ts">
import { mdiRefresh } from '@mdi/js';
import type { ModelReport, ModelTitle, SaidWordChange } from '@brigadasos/nadeshiko-shared/saidWords';
import AdminUiCard from '~/components/admin/ui/Card.vue';
import AdminUiPageHeader from '~/components/admin/ui/PageHeader.vue';
import AdminUiStatStrip from '~/components/admin/ui/StatStrip.vue';
import { saidWordsApi } from '~/utils/saidWords';
import { glossLanguageFor } from '~/utils/wordCard';

const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const titles = shallowRef<ModelTitle[]>([]);
const selected = ref('');
const query = ref('');
const word = ref('');
const changes = shallowRef<SaidWordChange[]>([]);
const report = shallowRef<ModelReport | null>(null);
const loading = ref(true);
const failed = ref(false);
const active = computed(() => titles.value.find((item) => item.publicId === selected.value));
const matches = computed(() => titles.value.filter((item) =>
  [item.title, item.japanese].some((text) => text.toLowerCase().includes(query.value.trim().toLowerCase())),
));
const stats = computed(() => [
  { id: 'titles', total: titles.value.length },
  { id: 'corrections', total: titles.value.reduce((sum, item) => sum + item.corrections, 0) },
  { id: 'pending', total: titles.value.filter((item) => item.pending).length },
  { id: 'review', total: titles.value.reduce((sum, item) => sum + item.review, 0) },
].map(({ id, total }) => ({ id, label: t(`adminModels.${id}`), value: formatNumber(total) })));

let turn = 0;
async function select(id: string) {
  const current = ++turn;
  selected.value = id;
  failed.value = false;
  changes.value = [];
  report.value = null;
  word.value = '';
  loading.value = true;
  try {
    const result = await saidWordsApi.list(id, glossLanguageFor(locale.value));
    if (current !== turn) return;
    changes.value = result.changes;
    report.value = result.release ?? null;
  } catch {
    if (current === turn) failed.value = true;
  } finally {
    if (current === turn) loading.value = false;
  }
}

async function load() {
  const current = ++turn;
  loading.value = true;
  failed.value = false;
  try {
    const result = await $fetch<{ titles: ModelTitle[] }>('/v1/admin/said-words/titles');
    if (current !== turn) return;
    titles.value = result.titles;
    const first = active.value ?? titles.value[0];
    if (first) await select(first.publicId);
  } catch {
    if (current === turn) failed.value = true;
  } finally {
    if (current === turn) loading.value = false;
  }
}

function update(rows: SaidWordChange[]) {
  changes.value = rows;
  const corrections = rows.reduce((sum, row) => sum + (row.byHand ? 0 : row.sentences.length), 0);
  titles.value = titles.value.map((title) => title.publicId === selected.value ? { ...title, corrections } : title);
}
interface Job {
  id: number; title: string; media: string; status: string; done: number; total: number;
  worker: number | null; release: number | null; expired: boolean; created: string;
}
interface Worker { id: number; name: string; lastSeen: string | null; online: boolean }
const api = '/v1/admin/said-words/jobs';
const tabs = ['Catalog', 'Jobs', 'Workers'] as const;
const tab = ref<typeof tabs[number]>('Catalog');
const jobs = shallowRef<Job[]>([]);
const workers = shallowRef<Worker[]>([]);
const busy = ref(false);
const issue = ref('');
const name = ref('');
const token = ref('');
const es = computed(() => locale.value.startsWith('es'));
const currentJob = computed(() => jobs.value.find(j => j.media === selected.value && !['cancelled','applied','rejected'].includes(j.status)));
const online = computed(() => workers.value.filter(w => w.online).length);
const labels: Record<string, [string,string]> = {
  queued:['En cola','Queued'], running:['Analizando','Running'], paused:['En pausa','Paused'],
  review:['Pendiente de aprobación','Ready for review'], indexing:['Indexando','Indexing'],
  applied:['Publicado','Published'], rejected:['Rechazado','Rejected'], cancelled:['Cancelado','Cancelled'],
  failed:['Error de análisis','Analysis failed'], pause:['Pausar','Pause'], resume:['Continuar','Resume'],
  retry:['Reintentar','Retry'], cancel:['Cancelar','Cancel'], approve:['Aprobar y publicar','Approve and publish'],
  reject:['Rechazar','Reject'], revoke:['Revocar acceso','Revoke access'],
};
const label = (key: string) => labels[key]?.[es.value ? 0 : 1] ?? key;
function controls(j: Job) {
  if (j.status === 'indexing') return j.expired ? ['retry'] : [];
  if (j.status === 'failed') return ['retry','cancel'];
  if (j.status === 'paused') return ['resume','cancel'];
  return ['queued','running'].includes(j.status) ? ['pause','cancel'] : [];
}
let timer: ReturnType<typeof setInterval>;
let sequence = 0;
async function refreshJobs() {
  const seq = ++sequence;
  try {
    const result = await $fetch<{jobs: Job[]; workers: Worker[]}>(api);
    if (seq !== sequence) return;
    const previous = currentJob.value?.status;
    jobs.value = result.jobs;
    workers.value = result.workers;
    if (!busy.value && !loading.value && previous !== currentJob.value?.status &&
        (currentJob.value?.status === 'review' || previous === 'review' || previous === 'indexing')) await load();
  } catch {
    issue.value = t('adminModels.error');
  }
}
async function run(action: string, id?: number) {
  if (busy.value) return;
  if (['approve','reject','cancel','revoke'].includes(action) &&
    !window.confirm(`${label(action)} · ${['approve','reject'].includes(action) ? active.value?.title : `#${id}`}?`)) return;
  busy.value = true;
  issue.value = '';
  try {
    const result = await $fetch<{token?:string}>(api, {
      method: 'POST', body: {action, id, name: name.value, media: selected.value, preview: action === "reject" ? currentJob.value?.release : report.value?.id},
    });
    if (result.token) { token.value = result.token; name.value = ''; }
    if (action === 'queue') tab.value = 'Jobs';
  } catch (err) {
    const detail = (err as {data?:{message?:string}}).data?.message;
    issue.value = detail || (es.value ? 'No se pudo completar la operación. Revisa el estado del trabajo.' : 'Operation failed. Check job status.');
  } finally {
    await refreshJobs();
    if (['approve','reject','retry'].includes(action)) await load();
    busy.value = false;
  }
}
function openJob(j: Job) {
  tab.value = 'Catalog';
  void select(j.media);
}
async function reload() {
  issue.value = '';
  await Promise.all([load(), refreshJobs()]);
}
onMounted(() => {
  void load();
  void refreshJobs();
  timer = setInterval(() => { if (!busy.value && !document.hidden) void refreshJobs(); }, 5000);
});
onBeforeUnmount(() => clearInterval(timer));

</script>

<template>
  <div class="space-y-5" data-testid="admin-models">
    <AdminUiPageHeader :title="t('adminModels.title')">
      <template #actions>
        <button class="nd-btn !h-8 !text-sm" type="button" :disabled="loading" @click="reload">
          <UiBaseIcon :path="mdiRefresh" :size="15" w="w-4" h="h-4" :class="{ 'animate-spin': loading }" />
          {{ t('adminLayout.reload') }}
        </button>
      </template>
    </AdminUiPageHeader>
    <nav class="flex flex-wrap items-center gap-2">
      <button type="button" v-for="key in tabs" :key="key" class="nd-btn !h-9" :aria-pressed="tab === key"
        :class="{ '!text-brand !border-brand': tab === key }" @click="tab = key; token = ''">
        {{ key }} <span v-if="key === 'Workers'">· {{ online }}/{{ workers.length }}</span>
      </button>
      <span class="ml-auto text-sm text-ink-muted">V1 · 310M · {{ es ? '99,7 % · sin reglas adicionales' : '99.7% · no extra rules' }}</span>
    </nav>
    <p v-if="issue" class="text-red-400" role="alert">{{ issue }}</p>
    <p v-if="!online" class="text-sm text-amber-500">{{ es ? 'Sin PC conectado. Los trabajos esperarán en la cola.' : 'No PC connected. Jobs will wait in the queue.' }}</p>
    <AdminUiCard v-if="tab === 'Workers'" title="Workers">
      <p class="mb-3 text-sm">{{ es ? 'Registra un PC y ejecuta scripts/model-worker.py con el entorno de V1 y la URL de la API. El PC inicia la conexión.' : 'Register a PC and run scripts/model-worker.py with the V1 environment and the API URL. The PC connects out.' }}</p>
      <details class="mb-4 text-sm">
        <summary class="cursor-pointer text-brand">{{ es ? 'Comando para conectar tu PC' : 'PC connection command' }}</summary>
        <p class="my-2">{{ es ? 'Desde la raíz del repositorio, sustituye la URL por la de tu API. Pega la clave cuando se solicite.' : 'From the repository root, replace the URL with your API origin. Paste the key when prompted.' }}</p>
        <code class="block break-all select-all">~/Documentos/nadeshiko-backups/own-model/.venv/bin/python scripts/model-worker.py --server https://api.example.org --token-file ~/.nadeshiko-production-key</code>
      </details>
      <form class="flex flex-wrap gap-2" @submit.prevent="run('register')">
        <input v-model.trim="name" class="max-w-xs" maxlength="80" required :placeholder="es ? 'Nombre del PC' : 'PC name'" />
        <button type="submit" class="nd-btn" :disabled="busy || !name || !!token">{{ es ? 'Registrar PC' : 'Register PC' }}</button>
      </form>
      <div v-if="token" class="my-4 space-y-2">
        <p>{{ es ? 'Copia la clave ahora. Solo se muestra una vez.' : 'Copy this key now. It is shown only once.' }}</p>
        <code class="block break-all select-all">{{ token }}</code>
        <button type="button" class="nd-btn" @click="token = ''">{{ es ? 'Ocultar' : 'Hide' }}</button>
      </div>
      <div v-for="w in workers" :key="w.id" class="flex flex-wrap items-center gap-3 border-b border-hairline py-4 text-sm">
        <strong>#{{ w.id }} · {{ w.name }}</strong>
        <span :class="w.online ? 'text-emerald-500' : 'text-ink-muted'">{{ w.online ? 'Online' : 'Offline' }}</span>
        <time v-if="w.lastSeen">{{ new Date(w.lastSeen).toLocaleString(locale) }}</time>
        <button type="button" class="nd-btn ml-auto" :disabled="busy" @click="run('revoke', w.id)">{{ label('revoke') }}</button>
      </div>
    </AdminUiCard>
    <AdminUiCard v-else-if="tab === 'Jobs'" title="Jobs">
      <p v-if="!jobs.length">{{ es ? 'Elige un anime en Catalog para empezar.' : 'Choose a title in Catalog to start.' }}</p>
      <article v-for="j in jobs" :key="j.id" class="flex flex-wrap items-center gap-4 border-b border-hairline py-4 text-sm">
        <div class="min-w-48 flex-1">
          <button type="button" class="text-left font-semibold hover:underline" @click="openJob(j)">#{{ j.id }} · {{ j.title }}</button>
          <small class="block text-ink-muted">{{ new Date(j.created).toLocaleString(locale) }} · V1 <span v-if="j.worker">· Worker #{{ j.worker }}</span></small>
        </div>
        <div class="w-52">
          <div class="flex justify-between gap-2"><span>{{ label(j.status) }}</span><small>{{ j.done }}/{{ j.total }}</small></div>
          <progress class="w-full accent-brand" :value="j.done" :max="j.total" />
        </div>
        <button type="button" v-if="j.status === 'review'" class="nd-btn !text-brand" @click="openJob(j)">{{ es ? 'Revisar' : 'Review' }}</button>
        <button type="button" v-for="a in controls(j)" :key="a" class="nd-btn" :disabled="busy" @click="run(a, j.id)">{{ label(a) }}</button>
      </article>
    </AdminUiCard>
    <template v-else>
    <AdminUiStatStrip :stats="stats" :loading="loading && !titles.length" />
    <p v-if="failed" role="alert" class="text-red-400">{{ t('adminModels.error') }}</p>
    <div class="grid items-start gap-4 lg:grid-cols-[minmax(240px,28%)_minmax(0,1fr)]">
      <AdminUiCard :title="t('adminModels.titles')" flush>
        <div class="p-3">
          <input v-model="query" type="search" :placeholder="t('adminModels.search')" :aria-label="t('adminModels.search')" />
        </div>
        <div class="max-h-64 overflow-auto lg:max-h-[65vh]">
          <p v-if="!loading && !failed && !matches.length" class="p-4 text-sm">{{ t('adminModels.empty') }}</p>
          <button v-for="item in matches" :key="item.publicId" type="button" :aria-pressed="selected === item.publicId"
            class="flex w-full items-center justify-between gap-2 border-t border-hairline px-4 py-3 text-left text-sm hover:bg-surface-hover"
            :class="selected === item.publicId ? 'bg-brand/10 text-brand' : 'text-ink'" @click="select(item.publicId)">
            <span>{{ item.title }}<small class="mt-1 block text-ink-muted">{{ item.version?.toUpperCase() || '—' }}
              <span v-if="item.pending" class="text-amber-500"> → {{ item.pending.toUpperCase() }}</span></small></span>
            <span class="tabular-nums">{{ formatNumber(item.corrections) }}</span>
          </button>
        </div>
      </AdminUiCard>
      <AdminUiCard v-if="active" :title="active.title" flush>
        <div v-if="loading" class="h-24 animate-pulse bg-surface-hover" />
        <div v-else-if="!failed" :key="active.publicId">
          <div class="flex flex-wrap items-center gap-3 p-4 text-sm">
            <button type="button" v-if="!currentJob" class="nd-btn !text-brand" :disabled="busy || active.indexing" @click="run('queue')">
              {{ busy ? '…' : active.version ? (es ? 'Volver a analizar' : 'Reanalyze') : (es ? 'Analizar' : 'Analyze') }} · V1
            </button>
            <template v-else>
              <button type="button" class="nd-btn" @click="tab = 'Jobs'">#{{ currentJob.id }} · {{ label(currentJob.status) }}</button>
              <template v-if="currentJob.status === 'review'">
                <button type="button" v-if="report?.status === 'preview' && report.id === currentJob.release" class="nd-btn !text-brand" :disabled="busy" @click="run('approve',currentJob.id)">{{ label('approve') }}</button>
                <button type="button" class="nd-btn" :disabled="busy" @click="run('reject',currentJob.id)">{{ label('reject') }}</button>
              </template>
            </template>
            <span class="text-ink-muted">{{ es ? 'El análisis solo genera una vista previa.' : 'Analysis only creates a preview.' }}</span>
          </div>
          <StudyCardsModelReport v-if="report" :report="report" class="mx-4" />
          <div class="flex flex-wrap items-center justify-between gap-3 border-y border-hairline p-4">
            <h2 class="font-semibold">{{ t('study.cards.changed.title') }} · {{ formatNumber(changes.length) }}</h2>
            <input v-model="word" class="max-w-xs" type="search" :placeholder="t('adminModels.words')" :aria-label="t('adminModels.words')" />
          </div>
          <StudyCardsChanged :model-value="changes" :media="active.publicId" :q="word.trim()" @update:model-value="update" />
        </div>
      </AdminUiCard>
    </div>
    </template>
  </div>
</template>

<style scoped>
input { width: 100%; padding: 8px 12px; border: 1px solid var(--line); border-radius: 8px; font-size: 14px; background: transparent; }
</style>
