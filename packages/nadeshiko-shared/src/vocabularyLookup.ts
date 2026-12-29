/**
 * How many word ids `/v1/user/vocabulary/states/lookup` takes at once.
 *
 * The controller set 5,000 for one episode's words (a feature film has about 2,500). The book reader
 * (#814) copied that cap, and the episode page and prep panel copied it again as `.slice(0, 5000)`.
 * Change the number here only.
 */
export const VOCABULARY_LOOKUP_MAX_IDS = 5_000;

/**
 * How far down the frequency list a lookup may return a rank. The book reader offers this as its
 * widest "most common" choice: a higher choice would colour words whose rank lookup answers as missing.
 */
export const VOCABULARY_LOOKUP_MAX_RANK = 10_000;
