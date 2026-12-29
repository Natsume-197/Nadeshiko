<script setup lang="ts">
import { mdiChevronRight } from '@mdi/js';
import { IMPORT_SOURCES } from '@brigadasos/nadeshiko-shared/studyImport';
import { APP_NAMES } from '~/utils/studyImport/apps';
import { DOWNLOADED_DECK } from '~/utils/studyImport/handOver';

/** The apps that cards can come from. Those of Anki also come without a file, which the window of a new deck tells. */
const { t } = useI18n();
const localePath = useLocalePath();
const { path: ankiPath } = useAnkiDoor();
</script>

<template>
  <div>
    <ul class="import-apps">
      <li v-for="source in IMPORT_SOURCES" :key="source">
        <NuxtLink :to="source === 'anki' ? localePath(ankiPath) : { query: { from: source } }" class="import-apps__app" :data-testid="`study-import-${source}`">
          <span>
            <b>{{ APP_NAMES[source] }}</b>
            <small>{{ t(`study.import.app.${source}`) }}</small>
          </span>
          <UiBaseIcon :path="mdiChevronRight" w="w-5" h="h-5" :size="20" />
        </NuxtLink>
      </li>
      <li>
        <NuxtLink :to="{ query: DOWNLOADED_DECK }" class="import-apps__app" data-testid="study-import-downloaded">
          <span>
            <b>{{ t('study.new.anki.downloaded') }}</b>
            <small>{{ t('study.new.anki.downloadedAbout') }}</small>
          </span>
          <UiBaseIcon :path="mdiChevronRight" w="w-5" h="h-5" :size="20" />
        </NuxtLink>
      </li>
    </ul>
    <p class="import-apps__others">{{ t('study.import.app.others') }}</p>
  </div>
</template>

<style scoped>
.import-apps > li,
.import-apps__others {
  border-top: 1px solid var(--study-line);
}

.import-apps__app {
  display: flex;
  min-height: 64px;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 14px 10px 20px;
  color: var(--ink-faint);
}

.import-apps__app:hover {
  background: var(--surface-hover);
}

.import-apps__app:focus-visible {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: -2px;
}

.import-apps__app b {
  display: block;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.45;
  color: var(--ink);
}

.import-apps__app small,
.import-apps__others {
  font-size: 13px;
  line-height: 20px;
  color: var(--ink-muted);
}

.import-apps__others {
  padding: 14px 20px;
}

@media (max-width: 640px) {
  .import-apps__app {
    padding-inline-start: 16px;
  }

  .import-apps__others {
    padding-inline: 16px;
  }
}
</style>
