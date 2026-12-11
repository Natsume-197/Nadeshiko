import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiKeyKind, ApiPermission } from '@app/models';
import {
  getCachedApiKey,
  invalidateApiKeyCacheForUser,
  SERVICE_API_KEY_CACHE_TTL_MS,
  setCachedApiKey,
} from '@app/middleware/authCacheStore';

describe('authCacheStore — API key TTLs', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    invalidateApiKeyCacheForUser(9901);
  });

  it('expires SERVICE keys after 60s while retaining USER metadata longer', () => {
    let now = 1_700_000_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);

    setCachedApiKey('nade_unit_service_key', {
      id: 'svc-1',
      userId: 9901,
      apiKeyKind: ApiKeyKind.SERVICE,
      permissions: [ApiPermission.READ_MEDIA],
    });
    setCachedApiKey('nade_unit_user_key', {
      id: 'usr-1',
      userId: 9901,
      apiKeyKind: ApiKeyKind.USER,
      permissions: [ApiPermission.READ_MEDIA],
    });

    // Still cached just before the 60s SERVICE TTL.
    now += SERVICE_API_KEY_CACHE_TTL_MS - 1_000;
    expect(getCachedApiKey('nade_unit_service_key')).toEqual({
      id: 'svc-1',
      userId: 9901,
      apiKeyKind: ApiKeyKind.SERVICE,
      permissions: [ApiPermission.READ_MEDIA],
    });

    // Expired right after 60s for SERVICE, while USER entry remains cached.
    now += 2_000;
    expect(getCachedApiKey('nade_unit_service_key')).toBeNull();
    expect(getCachedApiKey('nade_unit_user_key')?.apiKeyKind).toBe(ApiKeyKind.USER);
  });
});
