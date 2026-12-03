<script setup lang="ts">
import { handleApiError } from '~/utils/apiError';
import { mdiTagSearchOutline, mdiTextSearchVariant } from '@mdi/js';
import { useI18n } from 'vue-i18n';
import { resolveWordsResponse } from '~/utils/resolvers';
import { buildWordSearchPath } from '~/utils/routes';
import type { MultiSearchResult } from '~/types/search';

const { t } = useI18n();
const sdk = useNadeshikoSdk();

defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const closeModal = () => {
  showResults.value = false;
  emit('close');
};

/** Matches `SearchMultipleQuery.yaml` (`maxItems: 100`, `items.maxLength: 100`). */
const MAX_WORDS = 100;
const MAX_WORD_LENGTH = 100;
const COMMA_PATTERN = /[,、，]/;
const SEPARATOR_PATTERN = /[\n\r,、，]+/;

/** Parsed from `inputText` by the watcher below; the API takes the words as a list. */
const words = ref<string[]>([]);
const inputText = ref('');
/** Shows the parsed word count, or a "not available" label when the input is malformed. */
const wordCount = ref<number | string>(0);
const errorMessage = ref('');
const canSearch = computed(() => words.value.length > 0 && !errorMessage.value);
const wordsMatch = ref<MultiSearchResult[]>([]);
const totalWordsSearched = ref(0);
/** Whole words (the default), the exact phrase, or inside longer words (`憬` in `憧憬`); the two toggles exclude each other. */
const searchMode = ref<'WORD' | 'EXACT' | 'CONTAINS'>('WORD');
const checkExactSearch = computed({
  get: () => searchMode.value === 'EXACT',
  set: (on: boolean) => {
    searchMode.value = on ? 'EXACT' : 'WORD';
  },
});
const checkContainsSearch = computed({
  get: () => searchMode.value === 'CONTAINS',
  set: (on: boolean) => {
    searchMode.value = on ? 'CONTAINS' : 'WORD';
  },
});
/** The mode the shown results were searched with: the toggles stay live behind the results view. */
const searchedMode = ref<'WORD' | 'EXACT' | 'CONTAINS'>('WORD');
const SEARCH_TYPE_KEYS = {
  WORD: 'modalBatch.searchTypeNormal',
  EXACT: 'modalBatch.searchTypeExact',
  CONTAINS: 'modalBatch.searchTypeContains',
} as const;

/** A matched word opens the main search in the same mode it was counted in; the main search spells exact as quotes. */
const wordResultPath = (word: string) => {
  if (searchedMode.value === 'CONTAINS') return `${buildWordSearchPath(word)}?match=contains`;
  if (searchedMode.value === 'EXACT') return buildWordSearchPath(`"${word}"`);
  return buildWordSearchPath(word);
};
const isLoading = ref(false);
const showResults = ref(false);
const localePath = useLocalePath();

const sortedWordsMatch = computed(() => {
  const sortedItems = wordsMatch.value.slice().sort((a, b) => {
    const aTotalMatches = Number(a.matchCount);
    const bTotalMatches = Number(b.matchCount);

    if (aTotalMatches > bTotalMatches) return -1;
    if (aTotalMatches < bTotalMatches) return 1;
    if (a.isMatch && !b.isMatch) return -1;
    if (!a.isMatch && b.isMatch) return 1;
    return 0;
  });

  return sortedItems;
});

const getWordMatch = async () => {
  if (!canSearch.value) {
    return;
  }

  isLoading.value = true;
  showResults.value = true;

  try {
    const mode = searchMode.value;
    const data = await sdk.searchWords({
      query: {
        words: words.value,
        ...(mode === 'WORD' ? {} : { matchMode: mode }),
      },
    });
    searchedMode.value = mode;
    const response = data ? resolveWordsResponse(data) : { results: [] };
    wordsMatch.value = response.results;
    totalWordsSearched.value = words.value.length;
  } catch (error) {
    handleApiError('search:batch-words-failed', error, { toastKey: 'modalBatch.searchError' });
    // Return to the input on failure: result totals are unset or stale, which would show NaN or previous rows.
    // Keep the pasted words available for retry.
    showResults.value = false;
  } finally {
    isLoading.value = false;
  }
};

const goBackToInput = () => {
  showResults.value = false;
};

const percentageMatched = computed(() => {
  const matchCount = sortedWordsMatch.value.filter((item) => item.isMatch).length;
  // Guarded as well as unreachable: nothing renders this before a search has
  // returned, but `0 / 0` is `NaN` and `NaN.toFixed(2)` is the string "NaN",
  // which the template prints verbatim beside a percent sign.
  if (totalWordsSearched.value <= 0) return 0;
  return (matchCount / totalWordsSearched.value) * 100;
});

const wordsFound = computed(() => {
  return sortedWordsMatch.value.filter((item) => item.isMatch).length;
});

watch(inputText, (newValue) => {
  const parsedWords = newValue
    .replace(/[-*]/g, '')
    .split(SEPARATOR_PATTERN)
    .map((word) => word.trim())
    .filter((word) => word !== '');
  words.value = parsedWords;

  const trimmedInput = newValue.trim();
  const hasMixedSeparators = COMMA_PATTERN.test(trimmedInput) && /[\n\r]/.test(trimmedInput);
  const hasTooLongWord = parsedWords.some((word) => word.length > MAX_WORD_LENGTH);

  if (parsedWords.length > MAX_WORDS) {
    errorMessage.value = t('modalBatch.wordLimitExceeded', { count: parsedWords.length, max: MAX_WORDS });
    wordCount.value = parsedWords.length;
  } else if (hasMixedSeparators) {
    errorMessage.value = t('modalBatch.inputFormatError');
    wordCount.value = t('modalBatch.notAvailable');
  } else if (hasTooLongWord) {
    errorMessage.value = t('modalBatch.wordLengthExceeded', { max: MAX_WORD_LENGTH });
    wordCount.value = parsedWords.length;
  } else {
    errorMessage.value = '';
    wordCount.value = parsedWords.length;
  }
});
</script>

<template>
  <CommonBaseModal
    data-testid="batch-modal"
    :open="open"
    labelledby="nd-batch-modal-title"
    overlay-class="items-center justify-center bg-fixed-scrim/40"
    panel-class="max-h-[calc(100%-3.5rem)] w-full flex flex-col bg-background border border-hairline shadow-sm rounded-xl lg:max-w-3xl m-3 sm:mx-auto"
    @close="closeModal">
        <div class="nd-modal-header">
          <h3 id="nd-batch-modal-title" class="font-bold text-gray-800 dark:text-white">
            {{ showResults ? t("batchSearch.results.title") : t("batchSearch.title") }}
          </h3>
          <button type="button" @click="closeModal"
            class="inline-flex flex-shrink-0 justify-center items-center h-8 w-8 rounded-md text-gray-500 hover:text-gray-400 transition-all text-sm">
            <span class="sr-only">{{ t('modalBatch.closeSrOnly') }}</span>
            <svg aria-hidden="true" class="w-3.5 h-3.5" width="8" height="8" viewBox="0 0 8 8" fill="none"
              xmlns="http://www.w3.org/2000/svg">
              <path
                d="M0.258206 1.00652C0.351976 0.912791 0.479126 0.860131 0.611706 0.860131C0.744296 0.860131 0.871447 0.912791 0.965207 1.00652L3.61171 3.65302L6.25822 1.00652C6.30432 0.958771 6.35952 0.920671 6.42052 0.894471C6.48152 0.868271 6.54712 0.854471 6.61352 0.853901C6.67992 0.853321 6.74572 0.865971 6.80722 0.891111C6.86862 0.916251 6.92442 0.953381 6.97142 1.00032C7.01832 1.04727 7.05552 1.1031 7.08062 1.16454C7.10572 1.22599 7.11842 1.29183 7.11782 1.35822C7.11722 1.42461 7.10342 1.49022 7.07722 1.55122C7.05102 1.61222 7.01292 1.6674 6.96522 1.71352L4.31871 4.36002L6.96522 7.00648C7.05632 7.10078 7.10672 7.22708 7.10552 7.35818C7.10442 7.48928 7.05182 7.61468 6.95912 7.70738C6.86642 7.80018 6.74102 7.85268 6.60992 7.85388C6.47882 7.85498 6.35252 7.80458 6.25822 7.71348L3.61171 5.06702L0.965207 7.71348C0.870907 7.80458 0.744606 7.85498 0.613506 7.85388C0.482406 7.85268 0.357007 7.80018 0.264297 7.70738C0.171597 7.61468 0.119017 7.48928 0.117877 7.35818C0.116737 7.22708 0.167126 7.10078 0.258206 7.00648L2.90471 4.36002L0.258206 1.71352C0.164476 1.61976 0.111816 1.4926 0.111816 1.36002C0.111816 1.22744 0.164476 1.10028 0.258206 1.00652Z"
                fill="currentColor" />
            </svg>
          </button>
        </div>

        <div v-if="!showResults" class="overflow-y-auto">
          <div class="flex flex-row mx-auto">
            <div class="sm:mx-4 mx-auto flex flex-col">
              <div class="p-6 space-y-6 flex flex-col">
                <p class="text-base leading-relaxed text-gray-500 dark:text-gray-400">
                  {{ t("batchSearch.description1") }}.
                  <br />
                  <br />
                  {{ t("batchSearch.description2") }}.
                  <span class="underline underline-offset-4">{{ t("batchSearch.description3") }}</span>.
                  {{ t("batchSearch.description4") }}<span class="underline underline-offset-4">{{
                    t("batchSearch.description5") }}</span>.
                </p>

                <textarea v-model="inputText" autocomplete="off" rows="10"
                  class="nd-input"
                  :placeholder="t('modalBatch.examplePlaceholder')"></textarea>

              </div>
              <div class="px-4 sm:px-6 overflow-y-auto">
                <div class="space-y-4">
                  <div
                    class="flex flex-col bg-white border shadow-sm rounded-xl dark:bg-modal-input dark:border-modal-border">
                    <label for="nd-account-activity" class="flex p-4 md:p-5">
                      <span class="flex mr-5">

                        <UiBaseIcon :path="mdiTagSearchOutline" w="w-5 md:w-5" h="h-5 md:h-5" size=25 class="mt-1" />
                        <span class="ml-5">
                          <span class="block font-medium text-gray-800 dark:text-gray-200">{{
                            t("searchSettingsModal.exactMatchTitle") }}</span>
                          <span class="block text-sm text-gray-500">{{ t("searchSettingsModal.exactMatchDescription")
                            }}</span>
                        </span>
                      </span>

                      <input type="checkbox" id="nd-account-activity" data-testid="batch-exact-toggle" v-model="checkExactSearch"
                        class="relative shrink-0 w-[3.25rem] ml-auto h-7 bg-gray-100 checked:bg-none checked:bg-button-accent-main rounded-full cursor-pointer transition-colors ease-in-out duration-200 border border-transparent ring-1 ring-transparent  ring-offset-white focus:outline-none appearance-none dark:bg-neutral-700 dark:checked:bg-button-accent-main dark:focus:ring-offset-gray-800
              before:inline-block before:w-6 before:h-6 before:bg-white checked:before:bg-blue-200 before:translate-x-0 checked:before:translate-x-full before:shadow before:rounded-full before:transform before:ring-0 before:transition before:ease-in-out before:duration-200 dark:before:bg-gray-400 dark:checked:before:bg-blue-200">
                    </label>
                  </div>
                  <div
                    class="flex flex-col bg-white border shadow-sm rounded-xl dark:bg-modal-input dark:border-modal-border">
                    <label for="nd-batch-contains" class="flex p-4 md:p-5">
                      <span class="flex mr-5">
                        <UiBaseIcon :path="mdiTextSearchVariant" w="w-5 md:w-5" h="h-5 md:h-5" size=25 class="mt-1" />
                        <span class="ml-5">
                          <span class="block font-medium text-gray-800 dark:text-gray-200">{{
                            t("modalBatch.containsTitle") }}</span>
                          <span class="block text-sm text-gray-500">{{ t("modalBatch.containsDescription") }}</span>
                        </span>
                      </span>

                      <input type="checkbox" id="nd-batch-contains" data-testid="batch-contains-toggle" v-model="checkContainsSearch"
                        class="relative shrink-0 w-[3.25rem] ml-auto h-7 bg-gray-100 checked:bg-none checked:bg-button-accent-main rounded-full cursor-pointer transition-colors ease-in-out duration-200 border border-transparent ring-1 ring-transparent  ring-offset-white focus:outline-none appearance-none dark:bg-neutral-700 dark:checked:bg-button-accent-main dark:focus:ring-offset-gray-800
              before:inline-block before:w-6 before:h-6 before:bg-white checked:before:bg-blue-200 before:translate-x-0 checked:before:translate-x-full before:shadow before:rounded-full before:transform before:ring-0 before:transition before:ease-in-out before:duration-200 dark:before:bg-gray-400 dark:checked:before:bg-blue-200">
                    </label>
                  </div>
                </div>
              </div>
              <div v-if="errorMessage" role="alert" data-testid="batch-error" class="p-4 sm:p-6 ml-auto text-red-500">{{ errorMessage }}</div>
              <div v-if="!errorMessage" class="p-4 sm:p-6  leading-relaxed text-gray-500 dark:text-gray-400 ml-auto">
                {{ t("batchSearch.totalWords") }}: {{ wordCount }} / {{ MAX_WORDS }}
              </div>
            </div>
          </div>
        </div>

        <div v-else class="p-4 overflow-y-auto">
          <div class="flex flex-col">
            <div class="-m-1.5 overflow-x-auto">
              <div v-if="!isLoading" class="p-1.5 min-w-full inline-block align-middle">
                <div class="mb-2 text-sm leading-relaxed text-gray-500 dark:text-gray-400 ml-auto">
                  {{ t('modalBatch.searchTypeLabel', { type: t(SEARCH_TYPE_KEYS[searchedMode]) }) }}
                  <br />
                  {{ t("batchSearch.results.words") }}: {{ wordCount }}
                  <br />
                  {{ t("batchSearch.results.wordsWithMatch") }}: {{ wordsFound }}
                  <br />
                  {{ t("batchSearch.results.percentageMatched") }}: {{ percentageMatched.toFixed(2) }}%
                </div>
                <div class="border rounded-lg shadow overflow-hidden dark:border-modal-border dark:shadow-gray-900">
                  <table class="min-w-full divide-y dark:bg-neutral-800 divide-gray-200 dark:divide-white/30">
                    <thead>
                      <tr class="divide-x divide-gray-200 dark:divide-white/30">
                        <th scope="col" class="py-3 text-center text-xs font-medium text-white/60 uppercase">
                          {{ t("batchSearch.results.wordColumn") }}
                        </th>
                        <th scope="col" class="py-3 text-center text-xs font-medium text-white/60 uppercase">
                          {{ t("batchSearch.results.match") }}
                        </th>
                        <th scope="col" class="py-3 text-center text-xs font-medium text-white/60 uppercase">
                          {{ t("batchSearch.results.matchesCount") }}
                        </th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-gray-200 dark:divide-white/30">
                      <tr v-for="(item, index) in sortedWordsMatch">
                        <td
                          class="y-4 whitespace-nowrap text-base text-center font-medium text-gray-800 dark:text-gray-200">
                          <NuxtLink v-if="item.isMatch" :to="localePath(wordResultPath(item.word))"
                            class="text-blue-500 underline-offset-2 underline" target="_blank">
                            {{ item.word }}
                          </NuxtLink>
                          <span v-else>
                            {{ item.word }}
                          </span>
                        </td>

                        <td
                          class="py-4 whitespace-nowrap text-base font-medium text-gray-800 dark:text-gray-200 flex justify-center items-center">
                          <span :class="{
                            'bg-green-500/20 text-white': item.isMatch,
                            'bg-red-500/20 text-white': !item.isMatch
                          }"
                            class="bg-gray-100 mb-1 text-gray-800 text-xs font-medium flex justify-center items-center px-2.5 py-0.5 rounded w-full border dark:border-modal-border text-center">
                            {{ item.isMatch ? t("batchSearch.results.true") : t("batchSearch.results.false") }}
                          </span>
                        </td>

                        <td
                          class="py-4 whitespace-nowrap text-center text-base font-medium text-gray-800 dark:text-gray-200">
                          {{ item.matchCount }}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
              <div v-else-if="isLoading" class="p-1.5 min-w-full inline-block align-middle">
                <span
                  class="animate-spin text-center inline-block mt-1 mr-2 w-5 h-5 border-[3px] border-current border-t-transparent text-white rounded-full"
                  role="status" :aria-label="t('common.loading')">
                  <span class="sr-only">{{ t('common.loading') }}</span>
                </span>
                {{ t("batchSearch.results.searching") }}
              </div>
            </div>
          </div>
        </div>

        <div class="flex justify-end items-center gap-x-2 py-3 px-4 border-t dark:border-modal-border">
          <template v-if="!showResults">
            <button type="button" :disabled="!canSearch" @click="getWordMatch"
              class="h-14 lg:h-12 py-3 px-4 inline-flex justify-center items-center gap-2 rounded-md border font-medium bg-sgray text-gray-700 shadow-sm align-middle hover:bg-sgrayhover transition-all text-sm dark:border-modal-border dark:text-white dark:hover:text-white disabled:opacity-50 disabled:cursor-not-allowed">
              {{ t("batchSearch.search") }}
            </button>
            <button type="button"
              class="h-14 lg:h-12 py-3 px-4 inline-flex justify-center items-center gap-2 rounded-md border font-medium bg-sgray text-gray-700 shadow-sm align-middle hover:bg-sgrayhover transition-all text-sm dark:border-modal-border dark:text-white dark:hover:text-white"
              @click="closeModal">
              {{ t("batchSearch.close") }}
            </button>
          </template>
          <template v-else>
            <button type="button" @click="goBackToInput"
              class="h-14 lg:h-12 py-3 px-4 inline-flex justify-center items-center gap-2 rounded-md border font-medium bg-sgray text-gray-700 shadow-sm align-middle hover:bg-sgrayhover transition-all text-sm dark:border-modal-border dark:text-white dark:hover:text-white">
              {{ t("batchSearch.results.return") }}
            </button>
          </template>
        </div>
  </CommonBaseModal>
</template>
