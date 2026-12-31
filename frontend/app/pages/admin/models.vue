<script setup lang="ts">
import { mdiRefresh, mdiMagnify, mdiChevronRight, mdiPlay, mdiMonitor, mdiViewListOutline, mdiTrayFull, mdiCheckCircleOutline } from '@mdi/js';
import type { ModelReport, ModelTitle, SaidWordChange } from '@brigadasos/nadeshiko-shared/saidWords';
import AdminUiCard from '~/components/admin/ui/Card.vue';
import AdminUiPageHeader from '~/components/admin/ui/PageHeader.vue';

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
    showImpact.value = report.value?.status === 'preview' && report.value.changes.length > 0;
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
    const first = active.value;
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
  runId: string | null; version: string;
  id: number; title: string; media: string; status: string; done: number; total: number;
  worker: number | null; release: number | null; expired: boolean; created: string;
}
interface Worker { id: number; name: string; lastSeen: string | null; online: boolean }
const api = '/v1/admin/said-words/jobs';
const tabs = ['Catalog', 'Jobs', 'Workers'] as const;
const tab = ref<typeof tabs[number]>('Catalog');
const jobs = shallowRef<Job[]>([]);
const connected = ref(false);
const workers = shallowRef<Worker[]>([]);
const busy = ref(false);
const issue = ref('');
const name = ref('');
const token = ref('');
const es = computed(() => locale.value.startsWith('es'));
const openJobs = computed(() => new Map(jobs.value.filter(j => !['cancelled','applied','rejected'].includes(j.status)).map(j => [j.media,j])));
const currentJob = computed(() => openJobs.value.get(selected.value));
const filter = ref('all');
const broken = ref<string[]>([]);
const icons = { Catalog: mdiViewListOutline, Jobs: mdiTrayFull, Workers: mdiMonitor };
const local = (spanish: string, english: string) => es.value ? spanish : english;
const reviewCount = computed(() => jobs.value.filter(j => j.status === 'review').length);
const catalog = computed(() => titles.value.map(item => {
  const job = openJobs.value.get(item.publicId);
  const status = job?.status ?? (item.indexing ? 'indexing' : item.pending ? 'preview' : item.version ? 'active' : 'new');
  return {item,job,status};
}));
const matches = computed(() => catalog.value.filter(({item,status}) =>
  (filter.value === 'all' || (filter.value === 'outdated' && item.version !== 'v1') || filter.value === status || (filter.value === 'working' && ['running','paused','queued','indexing','failed'].includes(status))) &&
  [item.title,item.japanese].some(text => text?.toLowerCase().includes(query.value.trim().toLowerCase())),
));
const chosen = ref<string[]>([]);
const eligible = computed(() => matches.value.filter(({job,item}) => !job && !item.indexing && !item.pending).map(({item})=>item.publicId));
const selection = computed(() => {
  const ids = new Set(chosen.value);
  return eligible.value.filter(id => ids.has(id));
});
const all = computed(() => eligible.value.length > 0 && selection.value.length === eligible.value.length);
const group = ref('');
const notice = ref('');
const showImpact = ref(false);
const batches = computed(() => {
  const groups = new Map<string,{first:Job;items:Job[]}>();
  for (const job of jobs.value) {
    if (!job.runId) continue;
    const existing = groups.get(job.runId);
    if (existing) { existing.first = job; existing.items.push(job); }
    else groups.set(job.runId,{first:job,items:[job]});
  }
  return [...groups].map(([id,{items,first}])=>({
    id,items,first,
    finished:items.filter(j=>['review','indexing','applied','rejected'].includes(j.status)).length,
    ready:items.filter(j=>j.status==='review').length,
    actions:['pause','resume','retry','cancel'].filter(a=>items.some(j=>j.status!=='indexing' && controls(j).includes(a))),
  }));
});
const batch = computed(()=>batches.value.find(b=>b.id===group.value));
const reviewOnly = ref(false);
const visibleJobs = computed(()=>{
  const rows = batch.value?.items ?? jobs.value;
  return reviewOnly.value && batch.value ? rows.filter(j=>j.status==='review') : rows;
});
const fromJobs = ref(false);
async function runGroup(action:string) {
  if(busy.value) return;
  const media=selection.value;
  const queue=action==='queue';
  if(queue && (!media.length || !window.confirm(local(
    `¿Analizar ${media.length} títulos con V1? Los resultados quedarán pendientes de aprobación.`,
    `Analyze ${media.length} titles with V1? Results will wait for approval.`)))) return;
  if(action==='cancel' && !window.confirm(local('¿Cancelar los análisis sin terminar? Se conservan las vistas previas.', 'Cancel unfinished analyses? Completed previews will be kept.')))return;
  busy.value=true;
  issue.value='';
  notice.value='';
  try {
    const result=await $fetch<{runId:string|null;queued:number;skipped:number}>(api,{method:'POST',body:queue?
      {action:'queueRun',media,version:'v1'}:{action:`${action}Run`,runId:group.value}});
    if(queue){
      group.value=result.runId??'';
      reviewOnly.value=false;
      chosen.value=[];
      notice.value=local(`${result.queued} en cola · ${result.skipped} omitidos`,`${result.queued} queued · ${result.skipped} skipped`);
      switchTab('Jobs');
    }
  }catch{
    issue.value=local('No se pudo actualizar el lote. Revisa la cola.', 'Could not update the batch. Check the queue.');
  }finally{
    await refreshJobs();
    busy.value=false;
  }
}
const analyzed = (item: ModelTitle) => item.version ? local('Volver a analizar','Reanalyze') : local('Analizar','Analyze');
function switchTab(key: typeof tab.value) {
  tab.value = key;
  fromJobs.value = false;
  token.value = '';
  if (selected.value) {
    ++turn;
    selected.value = '';
    loading.value = false;
    failed.value = false;
  }
}

const online = computed(() => workers.value.filter(w => w.online).length);
const labels: Record<string, [string,string]> = {
  active:['Activo','Active'], new:['Sin analizar','Not analyzed'], preview:['Vista previa','Preview'],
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
    const previous = new Map(jobs.value.map(job => [job.id,job.status]));
    const changed = result.jobs.filter(next => next.status !== previous.get(next.id) &&
      ['review','applied','rejected','indexing'].includes(next.status));
    jobs.value = result.jobs;
    workers.value = result.workers;
    connected.value = true;
    if (!busy.value && !loading.value && previous.size && changed.length) {
      if (!active.value || changed.some(job=>job.media===selected.value)) await load();
      else {
        const data = await $fetch<{ titles: ModelTitle[] }>('/v1/admin/said-words/titles');
        if (seq === sequence) titles.value = data.titles;
      }
    }
  } catch {
    issue.value = t('adminModels.error');
  }
}
async function run(action: string, id?: number, media = selected.value) {
  if (busy.value) return;
  if (['approve','reject','cancel','revoke'].includes(action) &&
    !window.confirm(`${label(action)} · ${['approve','reject'].includes(action) ? active.value?.title : `#${id}`}?`)) return;
  busy.value = true;
  issue.value = '';
  try {
    const result = await $fetch<{token?:string}>(api, {
      method: 'POST', body: {action, id, name: name.value, media, preview: action === "reject" ? currentJob.value?.release : report.value?.id},
    });
    if (result.token) { token.value = result.token; name.value = ''; }
    if (action === 'queue') { group.value='';notice.value='';switchTab('Jobs'); }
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
  fromJobs.value = true;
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
  <div class="models" data-testid="admin-models">
    <AdminUiPageHeader v-if="!active" :title="t('adminModels.title')">
      <template #meta><span class="tag" title="310M">V1 · {{ local('99,7 %','99.7%') }}</span></template>
      <template #actions>
        <button type="button" v-if="connected" class="connection" @click="switchTab('Workers')">
          <i :class="{ green: online }" />{{ online ? local(`${online} PC en línea`,`${online} online`) : local('Sin conexión','Offline') }}
        </button>
        <button class="action" type="button" :aria-label="t('adminLayout.reload')" :title="t('adminLayout.reload')" :disabled="loading" @click="reload">
          <UiBaseIcon :path="mdiRefresh" :size="17" :class="{ 'animate-spin': loading }" />
        </button>
      </template>
    </AdminUiPageHeader>
    <div v-if="active" class="crumb">
      <button type="button" @click="switchTab('Catalog')">{{ t('adminModels.title') }}</button>
      <UiBaseIcon :path="mdiChevronRight" :size="16" />
      <button type="button" @click="switchTab(fromJobs ? 'Jobs' : 'Catalog')">{{ fromJobs ? local('Trabajos','Jobs') : local('Catálogo','Catalog') }}</button>
      <UiBaseIcon :path="mdiChevronRight" :size="16" />
      <span>{{ active.title }}</span>
      <button type="button" class="action ml-auto" :aria-label="t('adminLayout.reload')" @click="reload"><UiBaseIcon :path="mdiRefresh" :size="16" /></button>
    </div>
    <nav v-else>
      <button v-for="key in tabs" :key="key" type="button" :aria-pressed="tab === key" @click="switchTab(key)">
        <UiBaseIcon :path="icons[key]" :size="18" />
        {{ es ? { Catalog:'Catálogo', Jobs:'Trabajos', Workers:'Equipos' }[key] : key }}
        <span v-if="key === 'Jobs' && openJobs.size" class="count">{{ openJobs.size }}</span>
      </button>
    </nav>
    <p v-if="issue || failed" role="alert" class="text-red-400">{{ issue || t('adminModels.error') }}</p>
    <p v-if="connected && !online && tab !== 'Workers'" class="text-amber-500">{{ local('Los análisis esperarán hasta que conectes un PC.', 'Analyses will wait until a worker connects.') }}</p>
    <template v-if="tab === 'Workers'">
      <div class="section">
        <h2>{{ local('Equipos registrados','Registered workers') }}</h2>
        <p>{{ local('Los equipos conectados recogen trabajos de la cola automáticamente.', 'Connected computers pick up queued analyses automatically.') }}</p>
      </div>
      <AdminUiCard v-if="workers.length" flush>
        <div v-for="w in workers" :key="w.id" class="line">
          <UiBaseIcon :path="mdiMonitor" :size="23" />
          <div class="grow"><strong>{{ w.name }}</strong>
            <small>{{ w.lastSeen ? `${local('Última conexión','Last seen')} · ${new Date(w.lastSeen).toLocaleString(locale)}` : local('Esperando conexión','Waiting for connection') }}</small>
          </div>
          <span class="state" :data-state="w.online ? 'active' : 'new'"><i />{{ w.online ? local('En línea','Online') : local('Desconectado','Offline') }}</span>
          <button type="button" class="action danger" :disabled="busy" @click="run('revoke', w.id)">{{ label('revoke') }}</button>
        </div>
      </AdminUiCard>
      <details class="setup" :open="!workers.length || !!token">
        <summary>{{ local('Conectar otro PC','Register PC') }}</summary>
        <p>{{ local('Elige un nombre para generar una clave de conexión.', 'Choose a name to generate a connection key.') }}</p>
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
      </details>
    </template>
    <template v-else-if="tab === 'Jobs'">
      <div class="section"><h2>{{ local('Análisis recientes','Recent analyses') }}</h2>
        <p>{{ local('Cada análisis genera una vista previa. Solo se publica con tu aprobación.', 'Each analysis creates a preview. Only your approval publishes it.') }}</p>
      </div>
      <div v-if="batches.length" class="bar">
        <select v-model="group" :aria-label="local('Lote','Batch')" @change="notice='';reviewOnly=false">
          <option value="">{{ local('Todos los trabajos','All jobs') }}</option>
          <option v-for="b in batches" :key="b.id" :value="b.id">{{ local('Lote','Batch') }} #{{ b.first.id }} · {{ b.first.version.toUpperCase() }} · {{ new Date(b.first.created).toLocaleString(locale) }}</option>
        </select>
        <span v-if="notice" role="status">{{ notice }}</span>
      </div>
      <div v-if="batch" class="line batch">
        <div class="grow">
          <strong>{{ batch.finished }} / {{ batch.items.length }} {{ local('analizados','analyzed') }}</strong>
          <small>{{ batch.ready }} {{ local('por revisar','ready for review') }} · {{ batch.items.filter(j=>j.status==='failed').length }} {{ local('con errores','failed') }} · {{ batch.items.filter(j=>j.status==='cancelled').length }} {{ local('cancelados','cancelled') }}</small>
          <progress :value="batch.finished" :max="batch.items.length" />
        </div>
        <button type="button" class="action" :aria-pressed="reviewOnly" @click="reviewOnly=!reviewOnly">{{ reviewOnly ? local('Ver todos','Show all') : local('Solo por revisar','Review only') }}</button>
        <button v-for="a in batch.actions" :key="a" type="button" class="action" :disabled="busy" @click="runGroup(a)">{{ label(a) }} {{ local('lote','batch') }}</button>
      </div>
      <AdminUiCard flush>
        <div v-if="batch && !visibleJobs.length" class="empty">{{ local('No hay revisiones pendientes.','No pending reviews.') }}</div>
        <div v-else-if="!visibleJobs.length" class="empty">
          <p>{{ local('Aún no hay análisis.','No analyses yet.') }}</p>
          <button type="button" class="action primary" @click="switchTab('Catalog')">{{ local('Elegir anime','Choose a title') }}</button>
        </div>
        <article v-for="j in visibleJobs" :key="j.id" class="line">
          <button type="button" class="grow text-left hover:underline" @click="openJob(j)"><strong>{{ j.title }}</strong>
            <small>#{{ j.id }} · {{ new Date(j.created).toLocaleString(locale) }} <span v-if="j.worker">· {{ workers.find(w => w.id === j.worker)?.name }}</span></small>
          </button>
          <div class="progress">
            <span class="state" :data-state="j.status"><i />{{ label(j.status) }}</span>
            <small v-if="j.total">{{ formatNumber(j.done) }} / {{ formatNumber(j.total) }} {{ local('palabras','words') }}</small>
            <progress v-if="j.total && ['running','queued','paused'].includes(j.status)" :value="j.done" :max="j.total" />
          </div>
          <button v-if="j.status === 'review'" type="button" class="action primary" @click="openJob(j)">{{ local('Revisar','Review') }}</button>
          <button v-for="a in controls(j)" :key="a" type="button" class="action" :disabled="busy" @click="run(a,j.id)">{{ label(a) }}</button>
        </article>
      </AdminUiCard>
    </template>
    <template v-else-if="!active">
      <div class="bar">
        <div class="search">
          <UiBaseIcon :path="mdiMagnify" :size="19" />
          <input id="model-search" v-model="query" type="search" :placeholder="t('adminModels.search')" :aria-label="t('adminModels.search')" />
        </div>
        <select v-model="filter" :aria-label="local('Estado','Status')">
          <option value="all">{{ local('Todos los estados','All statuses') }}</option>
          <option value="review">{{ label('review') }} ({{ reviewCount }})</option>
          <option value="working">{{ local('En curso o con error','In progress or failed') }}</option>
          <option value="outdated">{{ local('Sin V1 activa','Not on V1') }}</option>
          <option value="active">{{ label('active') }}</option>
          <option value="new">{{ label('new') }}</option>
        </select>
        <span class="total" v-if="selection.length">{{ selection.length }} {{ local('seleccionados','selected') }}</span>
        <span class="total" v-else>{{ formatNumber(matches.length) }} {{ t('adminModels.titles').toLowerCase() }}</span>
        <button type="button" class="action primary" :disabled="busy || !eligible.length" @click="selection.length ? runGroup('queue') : chosen=[...eligible]">
          {{ selection.length ? local('Analizar lote','Analyze batch') : local('Seleccionar todos','Select all') }} ({{ selection.length || eligible.length }})
        </button>
      </div>
      <AdminUiCard flush>
        <div class="row headings">
          <input class="pick" type="checkbox" :aria-label="local('Seleccionar resultados disponibles','Select eligible titles')" :checked="all" :indeterminate="!!selection.length && !all" :disabled="!eligible.length" @change="chosen=all ? [] : [...eligible]" />
          <span>{{ local('Título','Title') }}</span><span>{{ local('Estado','Status') }}</span>
          <span class="num">{{ t('adminModels.corrections') }}</span><span />
        </div>
        <div v-if="!matches.length" class="empty">{{ loading ? local('Cargando…','Loading…') : t('adminModels.empty') }}</div>
        <div v-for="{item,job,status} in matches" :key="item.publicId" class="row entry">
          <input v-model="chosen" class="pick" type="checkbox" :value="item.publicId" :disabled="!!job || item.indexing || !!item.pending" :aria-label="item.title" />
          <button type="button" class="title" @click="select(item.publicId)">
            <img v-if="item.coverUrl && !broken.includes(item.publicId)" :src="item.coverUrl" alt="" loading="lazy" @error="broken.push(item.publicId)" />
            <span v-else class="poster" aria-hidden="true">{{ item.japanese?.slice(0,1) }}</span>
            <span><strong>{{ item.title }}</strong><small v-if="item.title !== item.japanese" lang="ja">{{ item.japanese }}</small></span>
          </button>
          <span class="state" :data-state="status"><i />{{ label(status) }}<span v-if="job && status === 'running'">{{ Math.floor(job.done / job.total * 100) }}%</span></span>
          <span class="num">{{ formatNumber(item.corrections) }}</span>
          <button v-if="job || item.indexing || item.pending" type="button" class="action" :class="{ primary: status === 'review' }" @click="select(item.publicId)">
            {{ status === 'review' ? local('Revisar','Review') : local('Ver detalles','Details') }}<UiBaseIcon :path="mdiChevronRight" :size="16" />
          </button>
          <button v-else type="button" class="action" :disabled="busy" @click="run('queue', undefined, item.publicId)">
            <UiBaseIcon :path="mdiPlay" :size="16" />{{ analyzed(item) }}
          </button>
        </div>
      </AdminUiCard>
    </template>
    <template v-else>
      <div class="identity">
        <img v-if="active.coverUrl && !broken.includes(active.publicId)" :src="active.coverUrl" alt="" @error="broken.push(active.publicId)" />
        <div class="grow">
          <h2>{{ active.title }}</h2>
          <small lang="ja">{{ active.japanese }}</small>
          <span v-if="active.version" class="state" data-state="active"><i />{{ active.version.toUpperCase() }} · {{ label('active') }}</span>
        </div>
        <button v-if="!currentJob && !active.indexing && !active.pending" type="button" class="action primary" :disabled="busy || loading" @click="run('queue')">
          <UiBaseIcon :path="mdiPlay" :size="16" />{{ analyzed(active) }}
        </button>
        <button v-else-if="currentJob && currentJob.status !== 'review'" type="button" class="action" @click="switchTab('Jobs')">{{ label(currentJob.status) }} →</button>
        <template v-if="report?.status === 'preview' && currentJob?.status === 'review'">
          <button type="button" class="action" :disabled="busy" @click="run('reject',currentJob.id)">{{ local('Descartar','Discard') }}</button>
          <button v-if="report.id === currentJob.release" type="button" class="action" :class="{ primary: report.changes.length > 0 }" :disabled="busy" @click="run('approve',currentJob.id)">{{ label('approve') }}</button>
        </template>
      </div>
      <div v-if="loading" class="h-24 animate-pulse bg-surface-hover" />
      <template v-else-if="!failed">
        <div v-if="report?.status === 'preview' && !report.changes.length" class="unchanged">
          <UiBaseIcon :path="mdiCheckCircleOutline" :size="18" />
          <strong>{{ local('Sin cambios','No changes') }}</strong>
          <span>{{ local('La vista previa coincide con las correcciones activas.', 'The preview matches the active corrections.') }}</span>
        </div>
        <div class="bar detailbar">
          <div class="switcher">
            <button type="button" :aria-pressed="!showImpact" @click="showImpact=false">{{ t('adminModels.corrections') }} <span>{{ formatNumber(active.corrections) }}</span></button>
            <button v-if="report?.changes.length" type="button" :aria-pressed="showImpact" @click="showImpact=true">
              {{ report.status === 'preview' ? local('Cambios propuestos','Proposed changes') : local('Última publicación','Last release') }} <span>{{ report.changes.length }}</span>
            </button>
          </div>
          <input v-if="!showImpact" v-model="word" type="search" :placeholder="t('adminModels.words')" :aria-label="t('adminModels.words')" />
        </div>
        <AdminUiCard v-if="showImpact && report" flush>
          <StudyCardsModelReport :key="report.id" :report="report" open class="impact" />
        </AdminUiCard>
        <AdminUiCard v-else flush>
          <StudyCardsChanged :key="active.publicId" :model-value="changes" :media="active.publicId" :q="word.trim()" @update:model-value="update" />
        </AdminUiCard>
      </template>

    </template>
  </div>
</template>
<style scoped>
.row{display:grid;grid-template-columns:18px minmax(180px,1fr) minmax(148px,19%) 160px 170px;align-items:center;gap:15px}
.connection,.state,.total{font-size:13px;color:var(--quiet);width:fit-content}
.models { display:grid; grid-template-columns:minmax(0,1fr); gap:20px; font-size:14px; --border:color-mix(in srgb,currentColor 13%,transparent); --quiet:var(--ink-muted,#999); --tint:color-mix(in srgb,currentColor 5%,transparent); }
nav,.line,.bar,.actions,.title,.connection,.action,.search,.state,nav button {display:flex; align-items:center;gap:8px}
nav {border-bottom:1px solid var(--border);gap:26px}
nav button {font-weight:600;color:var(--quiet);padding:8px 2px 13px;border-bottom:2px solid transparent;margin-bottom:-1px}
.switcher button{padding-block:8px;color:var(--quiet);border-bottom:2px solid transparent}
nav button[aria-pressed=true]{color:inherit;border-color:#f34e52}
nav button:hover,.title:hover strong {color:#f65c60}
.tag,.count {font-size:12px;border-radius:6px;padding:3px 8px;background:var(--tint);color:var(--quiet)}
.count {background:#f052521c;color:#ed6262;padding:1px 6px}
.connection{margin-right:8px}
i{display:inline-block;width:7px;height:7px;background:currentColor;border-radius:100%;flex:none}
.green,[data-state=active] i,[data-state=applied] i{color:#32bb89}
[data-state=review],[data-state=paused]{color:light-dark(#946011,#fac26a)}
[data-state=running],[data-state=indexing]{color:light-dark(#2069bb,#7cb7ff)}
[data-state=failed],.danger:hover{color:#f65c60}
.bar,.line,.actions {gap:14px;flex-wrap:wrap}
.line,.row {padding:13px 20px}
.line + .line,.row + .row,.actions {border-top:1px solid var(--border)}
.actions {padding-top:16px;margin-top:18px;justify-content:flex-end}
h2{font-size:20px;font-weight:650;letter-spacing:-.02em}
small,.section p,.setup p,.empty {display:block;color:var(--quiet);margin-top:4px}
small {font-size:12px}
.section h2{margin-top:6px}
.progress {min-width:175px}
progress {width:100%;height:6px;accent-color:#f34e52}
input,select,.action,.search,.setup{border:1px solid var(--border);border-radius:8px;background:transparent;padding:8px 12px}
select{color:inherit;max-width:100%;height:39px}
option{background:Canvas;color:CanvasText}
.action{font-weight:550;font-size:13px;gap:5px;min-height:34px;justify-content:center;padding:6px 12px;transition:background .15s}
.action:hover,.entry:hover {background:var(--tint)}
.action.primary{color:white;background:#d93541;border-color:transparent}
.action.primary:hover{background:#be2b36}
.action:disabled{opacity:.5;cursor:wait}
input {max-width:100%}
.search {color:var(--quiet);flex:1;max-width:400px;min-width:min(215px,100%)}
.search:focus-within{border-color:#ef5959}
.search input{width:100%;outline:none;color:var(--ink);min-width:0;border:0;padding:0}
.total{margin-left:auto}
.headings {color:var(--quiet);font-size:12px;font-weight:550;background:color-mix(in srgb,currentColor 3%,transparent)}
.num{text-align:right;font-variant-numeric:tabular-nums}
.row .action{justify-self:end;min-width:120px}
.title {text-align:left;gap:14px;overflow-wrap:anywhere}
.title img,.poster{width:38px;height:52px;border-radius:5px;object-fit:cover;flex:none;background:var(--tint)}
.poster{display:grid;place-items:center;font-size:19px;color:var(--quiet)}
.setup{padding:16px 20px;overflow:auto}
.setup summary{cursor:pointer;font-weight:600}
.setup[open] > * + * {margin-top:16px}
.empty{padding:50px 10px;text-align:center}
.empty .action {margin:15px auto}
.pick{width:16px;height:16px;accent-color:#e33a44;cursor:pointer;padding:0}
.pick:disabled{opacity:.3;cursor:default}
.entry:has(.pick:checked){background:#e038420d}
.batch{border:1px solid var(--border);border-radius:10px}
.crumb,.identity,.unchanged,.switcher{display:flex;align-items:center;gap:10px}
.crumb{font-size:13px;color:var(--quiet)}
.crumb span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.crumb button:hover{color:var(--ink)}
.identity{flex-wrap:wrap;gap:14px}
.identity h2{font-size:25px;line-height:1.25}
.identity img{width:68px;height:94px;object-fit:cover;border-radius:7px}
.identity .state{margin-top:7px}
.identity small{font-size:14px}
.unchanged{font-size:13px;padding-top:15px;border-top:1px solid var(--border);flex-wrap:wrap}
.unchanged span{color:var(--quiet)}
.unchanged :deep(svg){color:#32bb89}
.detailbar{justify-content:space-between}
.switcher{gap:18px;flex-wrap:wrap}
.switcher button[aria-pressed=true]{color:inherit;font-weight:600;border-color:#ef4d55}
.switcher span{font-size:12px;padding:3px 6px;border-radius:6px;background:var(--tint)}
.impact{margin:0;border:none;background:transparent}
@media(max-width:950px){
.row{grid-template-columns:18px minmax(0,1fr) 165px 140px}
.num{display:none}
}
@media(max-width:700px){
.models{gap:15px}
nav{gap:14px;overflow:auto}
nav button{font-size:13px;gap:4px}
nav :deep(svg){display:none}
.row{grid-template-columns:18px minmax(0,1fr) auto;gap:6px;padding:12px}
.row .state{grid-column:2;padding-left:50px;font-size:12px}
.row .action{grid-area:1/3/3;min-width:0;padding:6px 8px;max-width:110px}
.headings,.tag{display:none}
.entry .pick{grid-row:1/3}
.identity .grow{width:calc(100% - 90px)}
.crumb{gap:4px}
.crumb button{flex:none}
.total{margin-left:0}
.title{gap:12px}
.bar{gap:8px}
.search{max-width:none}
.line{padding:14px}
}
</style>
