import { describe, expect, it } from 'vitest';
import { withoutParts } from './grammarPanel';

describe('withoutParts', () => {
  const whole = { slug: 'dake-de-naku', b: 4, e: 9 };
  const inside = { slug: 'dake', b: 4, e: 6 };
  const alone = { slug: 'dake', b: 12, e: 14 };

  it('leaves out a point that is only a piece of a longer one, but not where it stands alone', () => {
    expect(withoutParts([inside, whole, alone])).toEqual([whole, alone]);
    expect(withoutParts([alone])).toEqual([alone]);
  });

  it('counts a part that starts before the longer point', () => {
    const almost = { slug: 'tokoro-datta', b: 5, e: 10 };
    expect(withoutParts([{ slug: 'tokoro-da', b: 0, e: 10 }, almost])).toEqual([almost]);
  });
});
