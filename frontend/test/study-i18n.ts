import { createI18n } from 'vue-i18n';
import en from '../i18n/locales/en.json';
import formats from '../i18n/i18n.config';

/** For what draws a text with something of its own inside. */
export const studyI18nPlugin = createI18n<{ message: typeof en; number: typeof formats.numberFormats.en }, 'en', false>(
  {
    legacy: false,
    locale: 'en',
    messages: { en },
    numberFormats: { en: formats.numberFormats.en },
  },
);
/** The site's own English texts, for tests that read what the reader reads. */
export const studyI18n = studyI18nPlugin.global;
