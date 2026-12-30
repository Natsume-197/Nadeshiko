// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { computed, reactive, ref } from 'vue';
import type { CustomTheme } from '~/utils/customTheme';

let status: number | null = null;
const handleApiError = vi.fn();
vi.mock('~/utils/apiError', () => ({
  handleApiError: (...a: unknown[]) => handleApiError(...a),
  apiErrorStatus: () => status,
}));
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (k: string) => k }) }));
vi.stubGlobal('useI18n', () => ({ t: (k: string) => k }));

const updateUserPreferences = vi.fn();
const saveThemePreference = vi.fn();
const store = reactive({ isLoggedIn: true, preferences: {} as Record<string, unknown>, saveThemePreference });
const preference = ref('dark');
const customTheme = ref<CustomTheme | null>(null);
const tried = ref<CustomTheme | null>(null);
const shownTheme = computed(() => tried.value ?? (preference.value === 'custom' ? customTheme.value : null));
const setPreference = vi.fn((value: string) => {
  tried.value = null;
  preference.value = value;
});
const setCustomTheme = vi.fn((value: CustomTheme) => {
  customTheme.value = value;
  setPreference('custom');
});

vi.stubGlobal('userStore', () => store);
vi.stubGlobal('useNadeshikoSdk', () => ({ updateUserPreferences }));
vi.stubGlobal('useIsDark', () => ref(true));
vi.stubGlobal('useThemePreference', () => ({
  preference,
  setPreference,
  customTheme,
  shownTheme,
  tryTheme: (theme: CustomTheme | null) => {
    tried.value = theme;
  },
  setCustomTheme,
}));

const { default: ThemeSettings } = await import('./ThemeSettings.vue');

const ColorField = {
  props: ['label', 'modelValue', 'open'],
  emits: ['update:modelValue', 'update:open'],
  template: '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
};
const mountIt = () =>
  mount(ThemeSettings, {
    global: {
      stubs: {
        UiBaseIcon: true,
        StudyPlusMark: true,
        StudyPlusNote: { template: '<p data-testid="plus-note" />' },
        ColorField,
      },
    },
  });
type Wrapper = ReturnType<typeof mountIt>;
const tile = (w: Wrapper, id: string) => w.get(`[data-testid="${id}"]`);
const pressed = (w: Wrapper, id: string) => tile(w, id).attributes('aria-pressed');
const hasNote = (w: Wrapper) => w.find('[data-testid="plus-note"]').exists();
const settle = async () => {
  await vi.runAllTimersAsync();
  await flushPromises();
};
const refuse = () => {
  status = 403;
  updateUserPreferences.mockRejectedValue(new Error('403'));
};

const OWN: CustomTheme = { preset: 'custom', base: 'dark', accent: '#ff0000', background: '#101010' };

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  localStorage.clear();
  status = null;
  store.isLoggedIn = true;
  store.preferences = {};
  preference.value = 'dark';
  customTheme.value = null;
  tried.value = null;
  updateUserPreferences.mockReset().mockResolvedValue({});
});
afterEach(() => {
  vi.useRealTimers();
});

test('Dark, Light and the one of the device are applied at once, and the chosen one is marked', async () => {
  const wrapper = mountIt();
  expect(pressed(wrapper, 'theme-option-dark')).toBe('true');

  await tile(wrapper, 'theme-option-light').trigger('click');

  expect(setPreference).toHaveBeenCalledWith('light');
  expect(saveThemePreference).toHaveBeenCalledWith('light');
  expect(pressed(wrapper, 'theme-option-light')).toBe('true');
  expect(pressed(wrapper, 'theme-option-dark')).toBe('false');
});

describe('with Plus', () => {
  test('a palette shows at once, and is saved on the account', async () => {
    const wrapper = mountIt();

    await tile(wrapper, 'custom-theme-preset-midnight').trigger('click');
    expect(pressed(wrapper, 'custom-theme-preset-midnight')).toBe('true');
    expect(pressed(wrapper, 'theme-option-dark')).toBe('false');

    await settle();
    const sent = updateUserPreferences.mock.calls[0]?.[0];
    expect(sent).toMatchObject({ theme: 'custom', customTheme: { preset: 'midnight', base: 'dark' } });
    expect(setCustomTheme).toHaveBeenCalledWith(sent.customTheme);
    expect(hasNote(wrapper)).toBe(false);
  });

  test('a colour shows with each move, and only where it stops is saved', async () => {
    const wrapper = mountIt();
    const accent = tile(wrapper, 'custom-theme-accent');

    await accent.setValue('#111111');
    await accent.setValue('#123456');
    expect(shownTheme.value).toEqual({ preset: 'custom', base: 'dark', accent: '#123456', background: '#191919' });
    expect(updateUserPreferences).not.toHaveBeenCalled();

    await settle();
    expect(updateUserPreferences).toHaveBeenCalledTimes(1);
    expect(updateUserPreferences.mock.calls[0]?.[0].customTheme.accent).toBe('#123456');
  });

  test('the text follows the background', async () => {
    const wrapper = mountIt();
    await tile(wrapper, 'custom-theme-background').setValue('#fff8e8');
    expect(shownTheme.value?.base).toBe('light');
  });

  test('one’s own colours are still there after choosing a palette', async () => {
    const wrapper = mountIt();
    await tile(wrapper, 'custom-theme-accent').setValue('#123456');
    await settle();
    await tile(wrapper, 'custom-theme-preset-ocean').trigger('click');
    await settle();

    await tile(wrapper, 'custom-theme-own').trigger('click');
    await settle();
    expect(customTheme.value).toMatchObject({ preset: 'custom', accent: '#123456' });
  });

  test('what was being saved is not lost by closing', async () => {
    const wrapper = mountIt();
    await tile(wrapper, 'custom-theme-accent').setValue('#123456');
    wrapper.unmount();
    await settle();
    expect(updateUserPreferences).toHaveBeenCalledTimes(1);
    expect(shownTheme.value?.accent).toBe('#123456');
  });

  test('Dark chosen while a palette was being saved wins, on the account too', async () => {
    let answer = () => {};
    updateUserPreferences.mockReturnValue(
      new Promise<void>((resolve) => {
        answer = resolve;
      }),
    );
    const wrapper = mountIt();
    await tile(wrapper, 'custom-theme-preset-ocean').trigger('click');
    await vi.runAllTimersAsync();
    await tile(wrapper, 'theme-option-dark').trigger('click');
    saveThemePreference.mockClear();
    answer();
    await settle();

    expect(shownTheme.value).toBeNull();
    expect(setCustomTheme).not.toHaveBeenCalled();
    expect(saveThemePreference).toHaveBeenCalledWith('dark');
  });

  test('a theme that could not be saved goes back, and it is said', async () => {
    status = 500;
    updateUserPreferences.mockRejectedValue(new Error('500'));
    const wrapper = mountIt();
    await tile(wrapper, 'custom-theme-preset-ocean').trigger('click');
    await settle();
    expect(shownTheme.value).toBeNull();
    expect(handleApiError).toHaveBeenCalled();
  });
});

describe('without Plus', () => {
  test('a palette is only tried: it says so, and goes away on closing', async () => {
    refuse();
    const wrapper = mountIt();
    await tile(wrapper, 'custom-theme-preset-ocean').trigger('click');
    await settle();

    expect(pressed(wrapper, 'custom-theme-preset-ocean')).toBe('true');
    expect(hasNote(wrapper)).toBe(true);
    expect(handleApiError).not.toHaveBeenCalled();

    await tile(wrapper, 'custom-theme-preset-sepia').trigger('click');
    await settle();
    expect(updateUserPreferences).toHaveBeenCalledTimes(1);

    wrapper.unmount();
    expect(shownTheme.value).toBeNull();
    expect(preference.value).toBe('dark');
    expect(setCustomTheme).not.toHaveBeenCalled();
  });

  test('nor does it stay when the answer comes after closing', async () => {
    refuse();
    const wrapper = mountIt();
    await tile(wrapper, 'custom-theme-accent').setValue('#123456');
    wrapper.unmount();
    await settle();
    expect(shownTheme.value).toBeNull();
  });

  test('signed out, nothing is asked of the server', async () => {
    store.isLoggedIn = false;
    const wrapper = mountIt();
    await tile(wrapper, 'custom-theme-preset-ocean').trigger('click');
    await settle();
    expect(updateUserPreferences).not.toHaveBeenCalled();
    expect(hasNote(wrapper)).toBe(true);

    await tile(wrapper, 'theme-option-light').trigger('click');
    expect(hasNote(wrapper)).toBe(false);
  });
});

test('a palette is not also one’s own', () => {
  store.preferences = { customTheme: { preset: 'sepia', base: 'light', accent: '#a0522d', background: '#f4ecd8' } };
  expect(mountIt().find('[data-testid="custom-theme-own"]').exists()).toBe(false);
  store.preferences = { customTheme: OWN };
  expect(mountIt().find('[data-testid="custom-theme-own"]').exists()).toBe(true);
});
