import { config } from '@config/config';
import { isSmartSearchEnabled } from '@app/services/search/segmentDocument/comprehensionFilter';
import { describe, expect, it } from 'vitest';

describe('isSmartSearchEnabled', () => {
  it('reads the validated flag, which defaults off', () => {
    // 9007da37 compared process.env.SMART_SEARCH_ENABLED === 'true' beside the schema, so a typo stayed off
    // with no boot error. The flag is a booleanString on config now.
    expect(config.SMART_SEARCH_ENABLED).toBe(false);
    expect(isSmartSearchEnabled()).toBe(config.SMART_SEARCH_ENABLED);
  });
});
