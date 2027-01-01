<script setup lang="ts">
import {
  mdiCalendarArrowRight,
  mdiCheckAll,
  mdiDotsVertical,
  mdiImageRefreshOutline,
  mdiMovieOpenOutline,
  mdiPauseCircleOutline,
  mdiPencilOutline,
} from '@mdi/js';
import { STUDY_EXAMPLE } from '~/utils/studyExample';

/** What can be done with a card while it is studied: the card, with the menu that has it all, and a list as the one at the
 * end of the welcome. Each thing has the name and the icon that it has in that menu. */
const { t } = useI18n();
const { word, reading, picture, pictures, sentence } = STUDY_EXAMPLE;

const THINGS = [
  { id: 'known', name: 'study.review.known', icon: mdiCheckAll },
  { id: 'later', name: 'study.later.action', icon: mdiCalendarArrowRight },
  { id: 'scene', name: 'study.review.anotherScene', icon: mdiImageRefreshOutline },
  { id: 'suspend', name: 'study.review.suspend', icon: mdiPauseCircleOutline },
  { id: 'context', name: 'study.review.context', icon: mdiMovieOpenOutline },
  { id: 'edit', name: 'study.review.edit', icon: mdiPencilOutline },
];
</script>

<template>
  <div class="change" data-testid="study-how-card">
    <div class="change__card" aria-hidden="true">
        <span class="change__picture"><img :src="picture" :srcset="pictures" sizes="(max-width: 860px) 42vw, 544px" alt="" draggable="false" /></span>
        <span class="change__face">
          <span><b lang="ja">{{ word }}</b> <small lang="ja">{{ reading }}</small></span>
          <strong>{{ t('study.firstSteps.exampleMeaning') }}</strong>
          <span class="change__sentence" lang="ja">{{ sentence.before }}<em>{{ word }}</em>{{ sentence.after }}</span>
        </span>
        <span class="change__menu"><UiBaseIcon :path="mdiDotsVertical" w="w-6" h="h-6" :size="24" /></span>
    </div>
    <ul class="change__things">
      <li v-for="{ id, name, icon } in THINGS" :key="id">
        <UiBaseIcon :path="icon" w="w-6" h="h-6" :size="24" class="change__icon" />
        <span><b>{{ t(name) }}</b><small>{{ t(`study.firstSteps.card_${id}`) }}</small></span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
/* The card, as tall as what can be done with it. */
.change {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 64px;
}

.change__card {
  position: relative;
  display: flex;
  overflow: hidden;
  flex-direction: column;
  border-radius: 18px;
  background: var(--surface);
  box-shadow: 0 6px 18px rgb(0 0 0 / 18%);
}

/* It takes what the words leave, and asks for nothing. */
.change__picture {
  position: relative;
  overflow: hidden;
  min-height: 0;
  flex: 1;
}

.change__picture img {
  position: absolute;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top;
}

.change__face {
  display: grid;
  min-width: 0;
  justify-items: center;
  gap: 4px;
  padding: 14px 20px 20px;
  font-size: 17px;
  line-height: 26px;
  text-align: center;
}

.change__face b {
  font-size: 36px;
  font-weight: 600;
  line-height: 44px;
}

.change__face small {
  font-size: 15px;
  color: var(--ink-muted);
}

.change__face strong {
  font-weight: 600;
}

.change__sentence {
  color: var(--ink-muted);
}

.change__sentence em {
  font-style: normal;
  color: var(--accent-soft);
}

/* Where all of it is. */
.change__menu {
  position: absolute;
  top: 16px;
  right: 16px;
  display: grid;
  width: 44px;
  height: 44px;
  place-items: center;
  border-radius: 50%;
  background: var(--accent);
  color: #fff;
}

@media (prefers-reduced-motion: no-preference) {
  .change__menu {
    animation: change-call 2s ease-out 0.6s 3;
  }
}

@keyframes change-call {
  from {
    box-shadow: 0 0 0 0 color-mix(in srgb, var(--accent) 55%, transparent);
  }

  60%,
  to {
    box-shadow: 0 0 0 14px transparent;
  }
}

.change__things {
  display: grid;
  align-content: center;
  gap: clamp(14px, 3dvh, 30px);
  padding-block: 8px;
}

.change__things li {
  display: flex;
  gap: 18px;
}

.change__icon {
  flex-shrink: 0;
  color: var(--accent-soft);
}

.change__things b {
  display: block;
  font-size: 17px;
  font-weight: 600;
  line-height: 24px;
}

.change__things small {
  display: block;
  font-size: 15px;
  line-height: 22px;
  color: var(--ink-muted);
  text-wrap: pretty;
}

@media (max-width: 860px) {
  .change {
    grid-template-columns: minmax(0, 1fr);
    gap: 28px;
  }

  .change__card {
    height: clamp(128px, 100dvh - 690px, 300px);
    flex-direction: row;
  }

  .change__picture {
    flex: 0 0 42%;
  }

  .change__face {
    flex: 1;
    align-content: center;
    justify-items: start;
    padding: 12px 14px;
    font-size: 15px;
    line-height: 22px;
    text-align: start;
  }

  .change__face b {
    font-size: 26px;
    line-height: 34px;
  }

  .change__menu {
    top: 10px;
    right: 10px;
    width: 36px;
    height: 36px;
  }

  .change__things {
    gap: clamp(16px, 2.4dvh, 24px);
    padding: 0;
  }

  .change__things b {
    font-size: 16px;
    line-height: 22px;
  }

  .change__things small {
    font-size: 14px;
    line-height: 20px;
  }
}

/* All that can be done is in sight, so the card says less. */
@media (max-width: 640px) and (max-height: 740px) {
  .change {
    gap: 20px;
  }

  .change__card {
    height: 88px;
  }

  .change__sentence {
    display: none;
  }

  .change__things {
    gap: 11px;
  }

  .change__things b {
    font-size: 15px;
    line-height: 20px;
  }

  .change__things small {
    font-size: 13px;
    line-height: 18px;
  }
}
</style>
