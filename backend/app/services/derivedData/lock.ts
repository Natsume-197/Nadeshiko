/** Postgres advisory lock key for derived-data rebuilds. Same key in every environment; each has its own database.
 * `data:sync` holds it for a whole sync and the similarity worker for one rebuild, so they never rebuild at once. */
export const DATA_SYNC_LOCK_KEY = "hashtext('nadeshiko:data-sync')";
