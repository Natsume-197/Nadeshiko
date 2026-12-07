import type { NadeshikoErrorCode } from '@brigadasos/nadeshiko-sdk';
import { reportError } from '~/utils/reportError';
import { useToastError } from '~/utils/toast';

export interface HandleApiErrorOptions {
  /**
   * i18n key for the user-facing toast. When omitted, a generic message keyed
   * by the error code family is used. Pass `false` to suppress the toast for
   * flows that render the failure inline instead.
   */
  toastKey?: string | false;
  /** Extra context forwarded to the error pipeline (PostHog). */
  context?: Record<string, string>;
  /** Codes the caller handles itself; matching errors are rethrown untouched. */
  rethrow?: NadeshikoErrorCode[];
}

/**
 * Single funnel for failed API calls: reports through the observability
 * pipeline (with `code` and `traceId` when the backend provided them) and
 * surfaces a translated toast. Returns the normalized details so callers can
 * still branch on `code` for inline UI states.
 */
export function handleApiError(source: string, err: unknown, options: HandleApiErrorOptions = {}) {
  // Class identity does not survive the SSR boundary or a second copy of the SDK (8f9636c2).
  const known = apiErrorFields(err);
  if (known && options.rethrow?.includes(known.code)) {
    throw err;
  }

  reportError(source, err, {
    ...options.context,
    ...(known
      ? { code: known.code, status: String(known.status), ...(known.traceId ? { traceId: known.traceId } : {}) }
      : {}),
  });

  // Most callers reach this from an async catch block, where the Nuxt context is
  // no longer guaranteed. Reporting above always runs; the toast is best-effort.
  const nuxtApp = options.toastKey === false ? null : tryUseNuxtApp();
  if (nuxtApp) {
    const fallbackKey = known?.status === 429 ? 'errors.rateLimited' : 'errors.generic';
    useToastError(nuxtApp.$i18n.t(options.toastKey || fallbackKey));
  }

  return known;
}

export interface ApiErrorFields {
  code: NadeshikoErrorCode;
  status: number;
  traceId?: string;
}

/**
 * Read the problem-details fields off the object itself.
 *
 * A class check is a different function in each bundle, so an error that crossed SSR — sentence permalinks
 * rendered 500 for a missing id (8f9636c2) — or that was thrown by another copy of the SDK fails
 * `instanceof` while `status` and `code` are still on the object. Both fields are required: matching on
 * `code` alone also matched better-auth's `{ code, message }` bodies, which then reported as
 * `API error undefined`.
 */
export function apiErrorFields(err: unknown): ApiErrorFields | null {
  if (typeof err !== 'object' || err === null) return null;
  const candidate = err as { status?: unknown; code?: unknown; traceId?: unknown; instance?: unknown };
  if (typeof candidate.status !== 'number' || typeof candidate.code !== 'string' || candidate.code.length === 0) {
    return null;
  }
  const traceId =
    typeof candidate.traceId === 'string' && candidate.traceId.length > 0
      ? candidate.traceId
      : typeof candidate.instance === 'string' && candidate.instance.length > 0
        ? candidate.instance
        : undefined;
  return {
    code: candidate.code as NadeshikoErrorCode,
    status: candidate.status,
    ...(traceId ? { traceId } : {}),
  };
}

/**
 * Read status structurally: symlinked SDK source can produce separate client/server class identities, making
 * a class check unreliable during SSR. Undefined means no status is available.
 */
export function apiErrorStatus(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const candidate = err as { status?: unknown; statusCode?: unknown; response?: { status?: unknown } };
  if (typeof candidate.status === 'number') return candidate.status;
  if (typeof candidate.statusCode === 'number') return candidate.statusCode;
  if (typeof candidate.response?.status === 'number') return candidate.response.status;
  return undefined;
}

/**
 * Read a human-readable error `detail` from either an ofetch `FetchError` (`data.detail` / `response._data.detail`)
 * or a `NadeshikoError` (`detail`). Returns `undefined` when none is present.
 */
export function apiErrorDetail(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const candidate = err as {
    detail?: unknown;
    data?: { detail?: unknown };
    response?: { _data?: { detail?: unknown } };
  };
  for (const val of [candidate.detail, candidate.data?.detail, candidate.response?._data?.detail]) {
    if (typeof val === 'string' && val.trim().length > 0) return val.trim();
  }
  return undefined;
}

/**
 * Treat 400/404 as missing only when the URL id is the entire input: malformed ids fail validation before
 * lookup. Do not use this rule for calls with request bodies.
 */
export function isMissing(status: number | undefined): boolean {
  return status === 404 || status === 400;
}
