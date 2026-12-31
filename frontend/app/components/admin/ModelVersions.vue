<script setup lang="ts">
import { type ModelVersion, nameOfVersion } from '~/utils/saidWords';
import AdminUiBadge from './ui/Badge.vue';

/** Every version of our model that has read titles, and how much each one agrees with what the admins decided. */
defineProps<{ versions: ModelVersion[]; decided: number }>();

const { t } = useI18n();
const { formatNumber } = useFormat();
</script>

<template>
  <p class="max-w-3xl text-sm text-ink-muted" data-testid="models-decided">{{ t('adminWords.decided', { count: formatNumber(decided) }) }}</p>
  <div class="nd-admin-table-wrap">
    <table class="nd-admin-table">
      <thead>
        <tr>
          <th class="w-full">{{ t('adminWords.version') }}</th>
          <th class="!hidden !text-right sm:!table-cell">{{ t('adminWords.titles') }}</th>
          <th class="!hidden !text-right sm:!table-cell">{{ t('adminWords.changes') }}</th>
          <th class="!hidden !text-right sm:!table-cell">{{ t('adminWords.doubts') }}</th>
          <th class="!text-right">{{ t('adminWords.agrees') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="one in versions" :key="one.version" :data-testid="`models-version-${one.version}`">
          <td>
            <span class="flex items-center gap-3 whitespace-nowrap py-1.5">
              <b class="text-sm font-semibold text-ink">{{ nameOfVersion(one.version) }}</b>
              <AdminUiBadge v-if="one.isInUse" tone="success">{{ t('adminWords.inUse') }}</AdminUiBadge>
            </span>
          </td>
          <td class="!hidden text-right text-sm tabular-nums text-ink-muted sm:!table-cell">{{ formatNumber(one.titles) }}</td>
          <td class="!hidden text-right text-sm tabular-nums text-ink-muted sm:!table-cell">{{ formatNumber(one.changes) }}</td>
          <td class="!hidden text-right text-sm tabular-nums text-ink-muted sm:!table-cell">{{ formatNumber(one.doubts) }}</td>
          <td class="whitespace-nowrap text-right text-sm font-semibold tabular-nums" data-testid="models-agrees">
            {{ one.judged > 0 ? t('adminWords.agreesOf', { right: formatNumber(one.right), judged: formatNumber(one.judged) }) : '—' }}
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
