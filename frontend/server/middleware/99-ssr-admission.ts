import cluster from 'node:cluster';
import { metrics } from '@opentelemetry/api';
import { env } from '~~/config/env';
import { resolveEventTraffic } from '#shared/utils/traffic';
import { isReservedLocalePath } from '~~/server/utils/localeRouting';
import { logger } from '~~/server/utils/logger';
import { presentsBypassSecret, RATE_LIMIT_BYPASS_HEADER } from '~~/server/utils/rateLimitBypass';
import { type AdmissionLane, createAdmissionGate, resolveBotAdmissionCap } from '~~/server/utils/ssrAdmission';

// Cap renders per process; per-IP limits cannot bound distributed load. GET and HEAD both render, while reserved
// routes and the CI bypass do not consume slots. Useful concurrency overlaps backend waits without an unbounded queue.
// Eight slots bound each worker's render heap; at ~400ms per render under load, the original sizing estimated ~3s
// worst-case wait. Measured human peak was 0.67 renders/s against ~6/s capacity per worker (week to 2026-08-31).
// Bulk indexers share a smaller sub-cap (3 slots by default) and receive 429 with Retry-After so crawler bursts never
// crowd out human readers or trigger 5xx alerts. Low-volume high-value bots (Googlebot, OAI-SearchBot, live *-user AI
// fetchers, and link-preview unfurlers) stay in the priority lane alongside humans.
// Release on both finish and close, idempotently, so disconnects cannot leak slots.

const PRIORITY_BOT_FAMILIES = new Set([
  'googlebot',
  'google-inspectiontool',
  'oai-searchbot',
  'chatgpt-user',
  'claude-user',
  'perplexity-user',
  'mistralai-user',
  'discordbot',
  'telegrambot',
  'whatsapp',
  'twitterbot',
  'slackbot',
  'facebookexternalhit',
  'linkedinbot',
  'redditbot',
  'pinterestbot',
  'bluesky cardyb',
  'mastodon',
  'skypeuripreview',
]);

function admissionLaneForEvent(event: Parameters<typeof resolveEventTraffic>[0]): AdmissionLane {
  const { traffic, family } = resolveEventTraffic(event);
  if (traffic !== 'bot') return 'priority';
  if (family && PRIORITY_BOT_FAMILIES.has(family)) return 'priority';
  return 'bot';
}

const meter = metrics.getMeter('nadeshiko-frontend');

const rejectedCount = meter.createCounter('ssr.admission.rejected', {
  description: 'Page renders refused because this process was already at its in-flight cap',
  unit: '{request}',
});

const inFlightGauge = meter.createUpDownCounter('ssr.admission.in_flight', {
  description: 'Page renders currently admitted and being served by this process',
  unit: '{request}',
});

// Seed and refresh the delta metric so idle periods report zero, not NO DATA. unref avoids keeping the process alive.
const SERIES_HEARTBEAT_MS = 60_000;
rejectedCount.add(0);
setInterval(() => rejectedCount.add(0), SERIES_HEARTBEAT_MS).unref();

const botMax = resolveBotAdmissionCap(env.NUXT_SSR_MAX_INFLIGHT, env.NUXT_SSR_BOT_MAX_INFLIGHT);
const gate = createAdmissionGate(env.NUXT_SSR_MAX_INFLIGHT, botMax);

const PRIORITY_RETRY_AFTER_SECONDS = 2;
const BOT_RETRY_AFTER_SECONDS = 5;

// Throttle refusal logs so floods cannot overwhelm logging.
const LOG_INTERVAL_MS = 10_000;
let lastLoggedAt = 0;
let refusedSinceLog = 0;

export default defineEventHandler((event) => {
  if (event.method !== 'GET' && event.method !== 'HEAD') return;
  // Earlier middleware can await I/O after the client has disconnected. Its
  // close event has already happened, so attaching cleanup now would leak a slot.
  if (event.node.res.destroyed || event.node.res.writableEnded) return '';

  const path = getRequestURL(event).pathname;
  if (isReservedLocalePath(path)) return;

  if (presentsBypassSecret(getRequestHeader(event, RATE_LIMIT_BYPASS_HEADER), env.NUXT_RATE_LIMIT_BYPASS_SECRET)) {
    return;
  }

  const lane = admissionLaneForEvent(event);
  const release = gate.tryAcquire(lane);
  if (!release) {
    rejectedCount.add(1, { lane });
    refusedSinceLog += 1;
    const now = Date.now();
    if (now - lastLoggedAt >= LOG_INTERVAL_MS) {
      logger.warn(
        {
          path,
          lane,
          inFlight: gate.inFlight(),
          botInFlight: gate.botInFlight(),
          max: gate.max,
          botMax: gate.botMax,
          refused: refusedSinceLog,
          worker: cluster.worker?.id ?? 0,
        },
        'ssr admission: at capacity, refusing renders',
      );
      lastLoggedAt = now;
      refusedSinceLog = 0;
    }

    if (lane === 'bot') {
      setResponseStatus(event, 429, 'Too Many Requests');
      setResponseHeader(event, 'Retry-After', String(BOT_RETRY_AFTER_SECONDS));
      setResponseHeader(event, 'Cache-Control', 'no-store');
      setResponseHeader(event, 'Content-Type', 'text/plain; charset=utf-8');
      setResponseHeader(event, 'X-Nd-Admission', 'bot-throttled');
      return 'Too many concurrent crawler requests. Please retry shortly.';
    }

    setResponseStatus(event, 503, 'Service Unavailable');
    setResponseHeader(event, 'Retry-After', String(PRIORITY_RETRY_AFTER_SECONDS));
    setResponseHeader(event, 'Cache-Control', 'no-store');
    setResponseHeader(event, 'Content-Type', 'text/plain; charset=utf-8');
    setResponseHeader(event, 'X-Nd-Admission', 'refused');
    return 'Nadeshiko is busy right now. Please retry in a moment.';
  }

  inFlightGauge.add(1);
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    release();
    inFlightGauge.add(-1);
  };
  event.node.res.once('finish', finish);
  event.node.res.once('close', finish);
});
