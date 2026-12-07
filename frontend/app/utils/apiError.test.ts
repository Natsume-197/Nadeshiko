import { describe, expect, it, vi } from 'vitest';

const reportError = vi.hoisted(() => vi.fn());
vi.mock('~/utils/reportError', () => ({ reportError }));
vi.mock('~/utils/toast', () => ({ useToastError: vi.fn() }));

import { apiErrorFields, apiErrorStatus, handleApiError, isMissing } from './apiError';

/**
 * The case that matters is the last one. `apiErrorStatus` exists because
 * `instanceof NadeshikoError` is unreliable across the SSR boundary, so the
 * regression to guard against is someone "tidying" this back into a class
 * check -- which passes every unit test written against a real SDK error and
 * fails only in production, on the server, for pages that do not exist.
 */
describe('apiErrorStatus', () => {
  it('reads the status the SDK sets on its errors', () => {
    const err = Object.assign(new Error('Segment not found'), { status: 404 });
    expect(apiErrorStatus(err)).toBe(404);
  });

  it('reads statusCode, which is what h3 and $fetch use', () => {
    expect(apiErrorStatus({ statusCode: 404 })).toBe(404);
  });

  it('prefers status when both are present', () => {
    expect(apiErrorStatus({ status: 404, statusCode: 500 })).toBe(404);
  });

  it('returns undefined when there is no status to read', () => {
    // A call that never landed -- a network drop or an abort -- is not a 404 and
    // must stay distinguishable from one, or every outage renders as "this
    // sentence does not exist".
    expect(apiErrorStatus(new Error('fetch failed'))).toBeUndefined();
    expect(apiErrorStatus(null)).toBeUndefined();
    expect(apiErrorStatus(undefined)).toBeUndefined();
    expect(apiErrorStatus('404')).toBeUndefined();
    expect(apiErrorStatus({ status: '404' })).toBeUndefined();
  });

  it('identifies a plain object carrying the shape, without any class involved', () => {
    // Precisely the case a class check fails: same data, different realm, no
    // shared prototype.
    const acrossBundles = JSON.parse(JSON.stringify({ status: 404, code: 'NOT_FOUND' }));
    expect(apiErrorStatus(acrossBundles)).toBe(404);
  });
});

describe('apiErrorFields', () => {
  it('reads a plain object that is not a NadeshikoError instance', () => {
    // The sentence page at 8f9636c2^ did `error instanceof NadeshikoError` and rendered 500: the
    // object that crossed SSR had the fields and a different prototype.
    const acrossBundles = JSON.parse(
      JSON.stringify({ status: 404, code: 'NOT_FOUND', traceId: 'trace-1', detail: 'gone' }),
    );
    expect(acrossBundles).not.toBeInstanceOf(Error);
    expect(apiErrorFields(acrossBundles)).toEqual({ status: 404, code: 'NOT_FOUND', traceId: 'trace-1' });
  });

  it('accepts the problem-details instance field as the trace id', () => {
    expect(apiErrorFields({ status: 500, code: 'INTERNAL', instance: 'trace-2' })).toEqual({
      status: 500,
      code: 'INTERNAL',
      traceId: 'trace-2',
    });
  });

  it('ignores a code with no status, which is how better-auth errors look', () => {
    expect(apiErrorFields({ code: 'USER_ALREADY_EXISTS', message: 'taken' })).toBeNull();
    expect(apiErrorFields(new Error('fetch failed'))).toBeNull();
    expect(apiErrorFields(null)).toBeNull();
  });

  it('forwards code and status into the report even when the prototype is not the SDK class', () => {
    reportError.mockClear();
    const acrossBundles = { status: 404, code: 'NOT_FOUND', traceId: 'trace-9' };

    const known = handleApiError('sentence:load-failed', acrossBundles, { toastKey: false });

    expect(known).toEqual({ status: 404, code: 'NOT_FOUND', traceId: 'trace-9' });
    expect(reportError).toHaveBeenCalledWith('sentence:load-failed', acrossBundles, {
      code: 'NOT_FOUND',
      status: '404',
      traceId: 'trace-9',
    });
  });
});

describe('isMissing', () => {
  it('treats 404 as no such thing', () => {
    expect(isMissing(404)).toBe(true);
  });

  it('treats 400 as no such thing, because the id never reached a lookup', () => {
    // The half that was missed. Public ids are ^[A-Za-z0-9_-]{12}$ and the API
    // rejects anything else before the handler runs, so /sentence/13123123123
    // came back 400 and the page rendered 500.
    expect(isMissing(400)).toBe(true);
  });

  it('leaves real faults alone', () => {
    for (const status of [500, 502, 503, 429, 403, 401, 200, undefined]) {
      expect(isMissing(status)).toBe(false);
    }
  });
});
