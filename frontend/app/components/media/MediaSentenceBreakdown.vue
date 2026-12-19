<script setup lang="ts">
import type { Media } from '@brigadasos/nadeshiko-sdk';
import { isSmartSearchFilterAllowed } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { userStore } from '@/stores/auth';
import { type ComprehensionLevel, useVocabulary } from '~/composables/useVocabulary';
import { mediaSentencesPath } from '~/utils/routes';
import SentencesYouCanRead from './SentencesYouCanRead.vue';

const props = defineProps<{ media: Media; title?: string }>();
const user = userStore();
const router = useRouter();
const localePath = useLocalePath();
const { overview, isEnabled, hasProfile, mediaComprehension, paywallPrompt, setComprehensionFilter } = useVocabulary();
const profile = computed(() => isEnabled.value && hasProfile.value);
const { openLoginModal } = useLoginModal();

// The title uses aggregated counts. Only the episode page loads word impact and offers a free sample.
const report = computed(() => {
  if (!user.isLoggedIn || !profile.value || !isSmartSearchFilterAllowed(overview.value?.access)) return null;
  const stats = mediaComprehension.value[props.media.publicId];
  if (!stats?.totalRated) return null;
  const { totalRated, i0Count: i0, i1Count: i1, i2Count: i2 } = stats;
  if (i0 == null || i1 == null || i2 == null) return null;
  return {
    totalRated,
    readable: i0,
    buckets: { i0, i1, i2, i3Plus: Math.max(0, totalRated - i0 - i1 - i2) },
  };
});

async function openLevel(level: ComprehensionLevel) {
  if (!report.value) return;
  paywallPrompt.value = null;
  setComprehensionFilter(level, 'exact');
  await router.push(localePath(mediaSentencesPath(props.media)));
}
</script>

<template>
  <SentencesYouCanRead
    :media-title="title"
    title-overview
    can-practice
    :signed-in="user.isLoggedIn"
    :profile="profile"
    :report="report"
    @login="openLoginModal('episode_prep')"
    @open-level="openLevel"
  />
</template>
