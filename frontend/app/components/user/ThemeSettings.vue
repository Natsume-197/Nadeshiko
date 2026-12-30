<script setup lang="ts">
import { useLocalStorage } from '@vueuse/core';
import { useI18n } from 'vue-i18n';

import { apiErrorStatus, handleApiError } from '~/utils/apiError';
import { posthog } from '~/utils/posthogClient';
import {
  BASE_INK,
  baseFor,
  CUSTOM_THEME_PRESETS,
  type CustomTheme,
  type CustomThemePresetId,
  customThemeWarnings,
  decodeCustomTheme,
  encodeCustomTheme,
  isCustomTheme,
} from '~/utils/customTheme';
import ColorField from '~/components/user/ColorField.vue';
import ThemePreviewTile, { type ThemePreviewPalette } from '~/components/user/ThemePreviewTile.vue';

/**
 * What the window of the themes holds (ThemeWindow). Whatever is chosen shows on the site at once, each move of
 * a colour too, and there is nothing to apply: a moment later it is saved.
 *
 * Dark, Light and Match my device are for everyone and live in a cookie (see useThemePreference), so that the server's first
 * render is already in them. The palettes and the colours of one's own are part of Plus, which the server checks when they
 * are saved: who has not got it sees them for as long as this is open.
 */
const { t } = useI18n();
const store = userStore();
const { preference, setPreference, customTheme, shownTheme, tryTheme, setCustomTheme } = useThemePreference();
const isDark = useIsDark();

/** The site's own two, with their real colours (tailwind.css and themePalette.js). */
const DARK: CustomTheme = { base: 'dark', background: '#191919', accent: '#ef5552' };
const LIGHT: CustomTheme = { base: 'light', background: '#fcfcfb', accent: '#d63c39' };

const paletteOf = ({ base, background, accent }: CustomTheme): ThemePreviewPalette => ({
  background,
  accent,
  ink: BASE_INK[base],
});

type Appearance = 'dark' | 'light' | 'system';
const APPEARANCE: Array<{ id: Appearance; palette: ThemePreviewPalette; split?: ThemePreviewPalette }> = [
  { id: 'dark', palette: paletteOf(DARK) },
  { id: 'light', palette: paletteOf(LIGHT) },
  { id: 'system', palette: paletteOf(DARK), split: paletteOf(LIGHT) },
];
const PRESET_IDS = Object.keys(CUSTOM_THEME_PRESETS) as CustomThemePresetId[];

const isSame = (a: CustomTheme | null, b: CustomTheme) => !!a && encodeCustomTheme(a) === encodeCustomTheme(b);
const isOwn = (theme: CustomTheme | null | undefined): theme is CustomTheme =>
  isCustomTheme(theme) && !PRESET_IDS.some((id) => isSame(theme, CUSTOM_THEME_PRESETS[id]));

/** The account has room for one theme, so a palette takes the place of one's own colours: this browser remembers them. */
const lastOwn = useLocalStorage('nd-own-theme', '', { initOnMounted: true, writeDefaults: false });
const ownTheme = computed<CustomTheme | null>(
  () =>
    [shownTheme.value, store.preferences?.customTheme, customTheme.value, decodeCustomTheme(lastOwn.value)].find(isOwn) ??
    null,
);

/** The colours in sight, where one's own begin. */
const colors = computed(() => shownTheme.value ?? (isDark.value ? DARK : LIGHT));
const warnings = computed(() => (shownTheme.value ? customThemeWarnings(shownTheme.value) : []));
const opened = ref<'background' | 'accent' | null>(null);

/** The server said that they are not for this reader. */
const withoutPlus = ref(false);
const isOnlyTried = computed(() => shownTheme.value !== null && (withoutPlus.value || !store.isLoggedIn));

function selectAppearance(id: Appearance) {
  if (preference.value !== id) {
    posthog.capture('theme_changed', { theme: id, is_custom: false, $set: { theme: id } });
  }
  wanted = null;
  clearTimeout(timer);
  setPreference(id);
  void store.saveThemePreference(id);
}

/** What is shown and has still to be saved, or is being saved. */
let wanted: CustomTheme | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let isSaving = false;
let isGone = false;

function show(theme: CustomTheme, after = 0) {
  tryTheme(theme);
  clearTimeout(timer);
  if (isOnlyTried.value) return;
  wanted = theme;
  timer = setTimeout(save, after);
}

function changeColor(which: 'background' | 'accent', color: string) {
  const theme: CustomTheme = { ...colors.value, preset: 'custom', [which]: color };
  theme.base = baseFor(theme.background);
  lastOwn.value = encodeCustomTheme(theme);
  show(theme, 500);
}

async function save() {
  clearTimeout(timer);
  const theme = wanted;
  if (!theme || isSaving) return;
  isSaving = true;
  try {
    await useNadeshikoSdk().updateUserPreferences({ theme: 'custom', customTheme: theme });
    store.preferences = { ...store.preferences, theme: 'custom', customTheme: theme };
    if (wanted === theme) {
      wanted = null;
      setCustomTheme(theme);
      const preset = theme.preset ?? 'custom';
      posthog.capture('theme_changed', { theme: 'custom', is_custom: true, preset, base: theme.base, $set: { theme: 'custom' } });
    } else if (!wanted) {
      // Dark, Light or the one of the device was chosen meanwhile.
      void store.saveThemePreference(preference.value);
    }
  } catch (error) {
    if (apiErrorStatus(error) === 403) {
      wanted = null;
      withoutPlus.value = true;
      posthog.capture('custom_theme_patron_gate_hit', { preset: theme.preset ?? 'custom' });
      if (isGone) tryTheme(null);
    } else {
      if (wanted === theme) {
        wanted = null;
        tryTheme(null);
      }
      handleApiError('account:custom-theme-save-failed', error, {
        toastKey: 'accountSettings.account.preferenceError',
      });
    }
  } finally {
    isSaving = false;
    if (wanted) void save();
  }
}

onBeforeUnmount(() => {
  isGone = true;
  if (wanted) void save();
  else tryTheme(null);
});
</script>

<template>
  <div class="theme-settings" data-testid="theme-settings">
    <section :aria-label="t('accountSettings.themes.appearance')">
      <div class="theme-settings__tiles" data-testid="theme-appearance">
        <ThemePreviewTile
          v-for="option in APPEARANCE"
          :key="option.id"
          :palette="option.palette"
          :split="option.split"
          :label="t(`accountSettings.account.themeOptions.${option.id}`)"
          :selected="!shownTheme && preference === option.id"
          :data-testid="`theme-option-${option.id}`"
          @select="selectAppearance(option.id)"
        />
      </div>
    </section>

    <section :aria-label="t('accountSettings.themes.palettes')">
      <h3>{{ t('accountSettings.themes.palettes') }}<StudyPlusMark /></h3>
      <div class="theme-settings__tiles" data-testid="theme-patron">
        <ThemePreviewTile
          v-for="id in PRESET_IDS"
          :key="id"
          :palette="paletteOf(CUSTOM_THEME_PRESETS[id])"
          :label="t(`accountSettings.account.customTheme.presetNames.${id}`)"
          :selected="isSame(shownTheme, CUSTOM_THEME_PRESETS[id])"
          :data-testid="`custom-theme-preset-${id}`"
          @select="show(CUSTOM_THEME_PRESETS[id])"
        />
        <ThemePreviewTile
          v-if="ownTheme"
          :palette="paletteOf(ownTheme)"
          :label="t('accountSettings.themes.yourTheme')"
          :selected="isSame(shownTheme, ownTheme)"
          data-testid="custom-theme-own"
          @select="show({ ...ownTheme, preset: 'custom' })"
        />
      </div>
    </section>

    <section :aria-label="t('accountSettings.themes.yourColors')">
      <h3>{{ t('accountSettings.themes.yourColors') }}<StudyPlusMark /></h3>
      <div class="theme-settings__colors">
        <ColorField
          v-for="which in (['background', 'accent'] as const)"
          :key="which"
          :label="t(`accountSettings.account.customTheme.${which}`)"
          :model-value="colors[which]"
          :open="opened === which"
          :data-testid="`custom-theme-${which}`"
          @update:model-value="changeColor(which, $event)"
          @update:open="opened = $event ? which : null"
        />
      </div>
      <ul v-if="warnings.length" class="theme-settings__warnings" role="status" data-testid="custom-theme-warnings">
        <li v-for="warning in warnings" :key="warning">{{ t(`accountSettings.account.customTheme.warning_${warning}`) }}</li>
      </ul>
    </section>

    <StudyPlusNote
      v-if="isOnlyTried"
      class="theme-settings__plus"
      role="status"
      :title="t('accountSettings.themes.plusTitle')"
      :text="t('accountSettings.themes.plusText')"
      feature="custom_theme"
      placement="theme_settings"
    />
  </div>
</template>

<style scoped>
.theme-settings {
  display: grid;
  gap: 18px;
}

.theme-settings h3 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
  font-size: 14px;
  font-weight: 600;
  color: var(--ink);
}

.theme-settings__tiles {
  display: grid;
  gap: 6px;
  grid-template-columns: repeat(auto-fill, minmax(80px, 1fr));
  /* The names under the pages line up with the titles. */
  margin-inline: -4px;
}

.theme-settings__colors {
  display: grid;
  gap: 8px;
}

/* What it has to stay above, once it is there. */
.theme-settings:has(> .theme-settings__plus) .theme-settings__colors > * {
  scroll-margin-bottom: 130px;
}

.theme-settings__warnings {
  margin-top: 8px;
  font-size: 13px;
  color: var(--ink-muted);
}

/* In sight wherever the window is scrolled to, so what goes under it must not show through. */
.theme-settings .theme-settings__plus {
  position: sticky;
  z-index: 1;
  bottom: 0;
  background: color-mix(in srgb, var(--op) 8%, var(--background));
}
</style>
