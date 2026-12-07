import './boot';
import { z } from 'zod/v4';

const optionalString = z
  .string()
  .optional()
  .transform((v) => v || undefined);

const requiredString = z.string().trim().min(1);

const booleanString = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

const envSchema = z.object({
  ENVIRONMENT: z.enum(['local', 'development', 'production']),
  // Injected by Kamal from VERSION. Exposed only through /up so release gates
  // can prove the exact image they asked for is the one answering traffic.
  RELEASE_SHA: z.string().trim().default('unknown'),
  PORT: z.coerce.number().int().positive(),
  UUID_NAMESPACE: z.string().uuid(),
  R2_BASE_URL: z.string().url(),

  POSTGRES_HOST: requiredString,
  POSTGRES_PORT: z.coerce.number().int().positive(),
  POSTGRES_USER: requiredString,
  POSTGRES_PASSWORD: requiredString,
  POSTGRES_DB: requiredString,
  POSTGRES_ADMIN_HOST: optionalString,
  POSTGRES_ADMIN_PORT: z.coerce.number().int().positive().optional(),
  POSTGRES_ADMIN_USER: optionalString,
  POSTGRES_ADMIN_PASSWORD: optionalString,
  POSTGRES_ADMIN_DB: optionalString,

  ELASTICSEARCH_HOST: requiredString,
  ELASTICSEARCH_USER: requiredString,
  ELASTICSEARCH_PASSWORD: requiredString,
  ELASTICSEARCH_INDEX: requiredString,
  ELASTICSEARCH_ADMIN_USER: optionalString,
  ELASTICSEARCH_ADMIN_PASSWORD: optionalString,

  BETTER_AUTH_SECRET: requiredString,
  ALLOWED_WEBSITE_URLS: z.string().default(''),
  BASE_URL: requiredString,
  USERNAME_API_NADEDB: requiredString,
  EMAIL_API_NADEDB: requiredString,
  API_KEY_MASTER: requiredString,
  // Weekly refresh of our own dictionary (`dict` schema, ~1.9 GB with names) from jmdict-simplified and
  // JmdictFurigana. Off until the operator decides the server has the disk for it.
  DICTIONARY_REFRESH_ENABLED: booleanString,
  // Comprehension search ("sentences at your level"). Off until the operator sets it: a typo used to leave the
  // feature silently off because the flag was read with process.env outside this schema (9007da37).
  SMART_SEARCH_ENABLED: booleanString,
  // Custom Yomitan dictionaries per account (task 48). Off: the endpoints answer 404, lookups and sessions ignore
  // uploaded dictionaries, and no import worker runs, so a deploy needs no R2 secrets until the operator turns it on.
  USER_DICTIONARIES_ENABLED: booleanString,
  // Local cache directory for indexed user dictionary SQLite files (task 48). In deployed environments R2 is the
  // durable source of truth and this directory is a bounded LRU cache; in local dev with R2 unset it is the store.
  USER_DICTIONARIES_DIR: z.string().trim().min(1).default('./data/user-dictionaries'),
  USER_DICTIONARIES_CACHE_MAX_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(2 * 1024 * 1024 * 1024),
  // Most dictionary imports one container runs at once. Each one past the first also needs memory room
  // (`importAdmission.ts`), so this is a ceiling, not a promise.
  USER_DICTIONARY_IMPORT_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(1),
  // Cloudflare R2 (S3 API) storage for user dictionary `.sqlite` artifacts. Required outside `ENVIRONMENT=local` when
  // USER_DICTIONARIES_ENABLED is on.
  USER_DICT_R2_ENDPOINT: optionalString,
  USER_DICT_R2_BUCKET: optionalString,
  USER_DICT_R2_ACCESS_KEY_ID: optionalString,
  USER_DICT_R2_SECRET_ACCESS_KEY: optionalString,
  USER_DICT_R2_PREFIX: z.string().trim().default('user-dicts'),
  // The Sudachi sidecar (backend/sudachi) our parser analyses text with, e.g. http://sudachi:8090.
  // Required outside `ENVIRONMENT=local` so a deployed container never boots without its parser.
  SUDACHI_URL: optionalString,

  // Patreon is a connected account, not a sign-in provider. Its membership is
  // what unlocks patron perks and request boosts, so tokens stay server-side and encrypted.
  PATREON_OAUTH_CLIENT_ID: z.string().default(''),
  PATREON_OAUTH_CLIENT_SECRET: z.string().default(''),
  PATREON_OAUTH_REDIRECT_URI: z.string().default(''),
  PATREON_CAMPAIGN_ID: z.string().default(''),
  PATREON_CAMPAIGN_URL: z.string().url().default('https://www.patreon.com/c/NadeshikoApp'),
  PATREON_CREATOR_ACCESS_TOKEN: z.string().default(''),
  PATREON_CONNECTION_SECRET: z
    .string()
    .default('')
    .refine((value) => value === '' || value.length >= 32, {
      message: 'PATREON_CONNECTION_SECRET must be at least 32 characters (or empty to disable linking)',
    }),

  // Anime tracker OAuth (AniList in Phase 1, MAL in Phase 2). Empty defaults keep linking safely disabled until
  // credentials are configured in SSM / .env.
  ANILIST_OAUTH_CLIENT_ID: z.string().default(''),
  ANILIST_OAUTH_CLIENT_SECRET: z.string().default(''),
  ANILIST_OAUTH_REDIRECT_URI: z.string().default(''),
  MAL_OAUTH_CLIENT_ID: z.string().default(''),
  MAL_OAUTH_CLIENT_SECRET: z.string().default(''),
  MAL_OAUTH_REDIRECT_URI: z.string().default(''),
  TRACKER_CONNECTION_SECRET: z
    .string()
    .default('')
    .refine((value) => value === '' || value.length >= 32, {
      message: 'TRACKER_CONNECTION_SECRET must be at least 32 characters (or empty to disable tracker linking)',
    }),

  // TMDB v3 API key for J-drama request titles and posters. Optional: without it a drama request keeps the title the
  // reader typed and shows no poster.
  TMDB_API_KEY: z.string().default(''),

  API_KEY_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),
  API_KEY_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(150),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX_REQUESTS_PER_IP: z.coerce.number().int().positive().default(300),
  RATE_LIMIT_AUTH_MAX_REQUESTS_PER_IP: z.coerce.number().int().positive().default(60),
  // Feedback is unauthenticated and sends mail, so it gets its own much smaller
  // budget than the general one. Nobody has more than a handful of things to say
  // in a minute, and anyone who does can say them in one message.
  RATE_LIMIT_FEEDBACK_MAX_REQUESTS_PER_IP: z.coerce.number().int().positive().default(5),

  // Cap concurrent searches, not request rate, as the backend half of admission control for direct API callers the
  // frontend cannot see.
  SEARCH_MAX_INFLIGHT: z.coerce.number().int().positive().default(32),

  // The internal proxy secret exempts only authenticated frontend-proxy traffic from the backend IP limit; unset must
  // fail safe and limit everything.
  INTERNAL_PROXY_SECRET: optionalString,

  // Salt the pseudonymous access-log hash or omit it; rotating the salt intentionally breaks joins to older lines while
  // preserving aggregate usefulness.
  LOG_USER_SALT: optionalString,

  ID_OAUTH_GOOGLE: optionalString,
  SECRET_OAUTH_GOOGLE: optionalString,
  DISCORD_CLIENT_ID: optionalString,
  DISCORD_CLIENT_SECRET: optionalString,

  E2E_USER_PASSWORD: optionalString,

  // Who transactional mail comes from. Required, because a message with no
  // From is not a message.
  MAIL_FROM_EMAIL: requiredString,
  MAIL_FROM_NAME: requiredString,

  // Lifecycle mail uses a readable, real inbox rather than `noreply`; default it so templates do not promise replies to
  // an unwatched address. Replies follow From because no Reply-To is set.
  LIFECYCLE_FROM_EMAIL: z.string().default('hello@nadeshiko.co'),
  LIFECYCLE_FROM_NAME: z.string().default('Nadeshiko'),

  // The lifecycle switch defaults off and dry-runs selection without enqueueing or claiming rows, so enabling later
  // does not find every account already marked sent.
  LIFECYCLE_EMAILS_ENABLED: booleanString,

  // A staging recipient list permits real inbox/link checks while all other candidates remain dry-run; unset means
  // everyone only after the master switch is enabled.
  LIFECYCLE_EMAILS_ONLY_TO: optionalString,

  // Amazon SES (eu-north-1) is the only deployed transport. The key belongs to an IAM user scoped to the nadeshiko.co
  // identity and the two envelope senders; local and test runs leave all of these unset and use letter-opener.
  SES_AWS_REGION: z.string().default('eu-north-1'),
  SES_AWS_ACCESS_KEY_ID: optionalString,
  SES_AWS_SECRET_ACCESS_KEY: optionalString,
  // Every send names this environment's configuration set; without it SES publishes no events and bounces never
  // reach the suppression list.
  SES_CONFIGURATION_SET: optionalString,

  // SNS delivers SES events to /v1/webhooks/ses with this secret as basic-auth password. Unset fails closed: a forged
  // hard bounce would lock a reader out of magic-link sign-in.
  SES_WEBHOOK_SECRET: optionalString,
  // Only events from this topic are accepted, so another environment's topic cannot write into this database.
  SES_SNS_TOPIC_ARN: optionalString,

  // Where the feedback widget's messages land. Optional, and unset means the
  // notification is skipped, not that the feature is off: the row is stored
  // either way, so a missing address costs the email and nothing else. Local and
  // test runs therefore need no configuration.
  FEEDBACK_NOTIFICATION_TO: optionalString,

  OTEL_EXPORTER_OTLP_ENDPOINT: optionalString,
  OTEL_SERVICE_NAME: optionalString,

  // The server-side PostHog key only submits events; unset disables capture so local/test send nothing.
  POSTHOG_API_KEY: optionalString,
  POSTHOG_HOST: z.string().url().default('https://us.i.posthog.com'),

  DB_SLOW_QUERY_THRESHOLD_MS: z.coerce.number().int().nonnegative().default(200),

  // When enabled, pending TypeORM migrations run automatically on app boot
  // (before workers start). Set to "true" in deployed environments so a deploy
  // applies schema changes; left off for local/test where the schema is managed
  // explicitly via the db: scripts.
  RUN_MIGRATIONS_ON_BOOT: booleanString,

  LOG_LEVEL: optionalString,
  DB_LOG_LEVEL: optionalString,
});

export const config: Readonly<z.infer<typeof envSchema>> = Object.freeze(envSchema.parse(process.env));

// A boot error rather than a first failed parse job: running outside local dev without the sidecar would stall ingest.
if (config.ENVIRONMENT !== 'local' && !config.SUDACHI_URL) {
  throw new Error('SUDACHI_URL (the Sudachi sidecar) must be configured outside ENVIRONMENT=local');
}
// Once custom dictionaries are on, require R2 outside local dev so containers stay stateless across deploys.
if (
  config.USER_DICTIONARIES_ENABLED &&
  config.ENVIRONMENT !== 'local' &&
  (!config.USER_DICT_R2_ENDPOINT ||
    !config.USER_DICT_R2_BUCKET ||
    !config.USER_DICT_R2_ACCESS_KEY_ID ||
    !config.USER_DICT_R2_SECRET_ACCESS_KEY)
) {
  throw new Error(
    'USER_DICT_R2_ENDPOINT, USER_DICT_R2_BUCKET, USER_DICT_R2_ACCESS_KEY_ID, and USER_DICT_R2_SECRET_ACCESS_KEY ' +
      'must be configured outside ENVIRONMENT=local when USER_DICTIONARIES_ENABLED=true',
  );
}
export type AppConfig = z.infer<typeof envSchema>;
