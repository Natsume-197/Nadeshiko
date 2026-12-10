import { describe, it, expect } from 'vitest';
import { cleanSynopsis } from '@app/services/media/synopsis';

describe('cleanSynopsis', () => {
  it('turns catalogue HTML into plain text', () => {
    expect(cleanSynopsis('<p>Tom &amp; Jerry&#039;s <b>fight</b>.</p><p>Round two.</p>')).toBe(
      "Tom & Jerry's fight.\n\nRound two.",
    );
    expect(cleanSynopsis('Line one<br><br><br><br>Line two  \n')).toBe('Line one\n\nLine two');
  });

  it('answers null for nothing to show', () => {
    expect(cleanSynopsis(null)).toBeNull();
    expect(cleanSynopsis('  <br> ')).toBeNull();
  });
});
