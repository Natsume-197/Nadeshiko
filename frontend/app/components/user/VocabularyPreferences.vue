<script setup lang="ts">
import { freeSmartSearchQuota } from '~/utils/smartSearchQuota';
import { useVocabulary } from '~/composables/useVocabulary';

const { t } = useI18n();
const { overview, loading, working, loadOverview, setDerivationGroup } = useVocabulary();
const quota = computed(() => freeSmartSearchQuota(overview.value));
const requested = ref(false);
onMounted(async () => {
  await loadOverview();
  requested.value = true;
});
const groups = computed(() => overview.value?.derivationGroups ?? []);
const sections = computed(() => [true, false].map(recommended => ({
  recommended,
  items: groups.value.filter(group => group.byDefault === recommended),
})).filter(section => section.items.length));
</script>

<template>
  <div class="preferences" data-testid="derivation-groups">
    <p v-if="quota" class="preferences__about" data-testid="smart-search-daily-quota">{{ t('comprehensionFilter.dailyQuota', quota) }}</p>
    <p class="preferences__about">{{ t('vocabulary.derivations.intro') }}</p>
    <StudyGroup
      v-for="section in sections"
      :key="String(section.recommended)"
      page
      :title="section.recommended ? t('vocabulary.derivations.title') : t('vocabulary.derivations.offByDefault')"
    >
      <StudyLine v-for="group in section.items" :key="group.key" :name="t(`vocabulary.derivations.groups.${group.key}`)">
        <template #note><small lang="ja">{{ group.base }} → {{ group.derived }}</small></template>
        <StudySwitch
          :model-value="group.enabled"
          :label="t(`vocabulary.derivations.groups.${group.key}`)"
          :disabled="working"
          @update:model-value="setDerivationGroup(group.key, $event)"
        />
      </StudyLine>
    </StudyGroup>
    <template v-if="sections.length === 0">
      <p v-if="loading || !requested" role="status" class="preferences__about">{{ t('accountSettings.anki.loading') }}</p>
      <div v-else role="status" class="preferences__about preferences__failed">
        {{ t('errors.generic') }}
        <button type="button" class="nd-btn nd-study-btn" @click="loadOverview(true)">{{ t('searchErrors.retry') }}</button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.preferences {
  display: grid;
  gap: 20px;
}

.preferences__about {
  max-width: 65ch;
  font-size: 14px;
  line-height: 1.5;
  color: var(--ink-muted);
}

.preferences__failed {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}
</style>
