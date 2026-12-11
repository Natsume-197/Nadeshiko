import { describe, it, expect } from 'vitest';
import {
  Deconjugator,
  deconjugate,
  MAX_CHAIN_DEPTH_ABOVE_INPUT_LENGTH,
  MAX_TEXT_GROWTH_FROM_ORIGINAL,
  type DeconjugatedForm,
  type DeconjugationRule,
} from '@app/services/parser/deconjugator';

/** Same key as `DeconjugatorTests.FormatForm`: the seen chain is compared as a set. */
const formatForm = (form: DeconjugatedForm) =>
  [form.text, form.originalText, form.tags.join(','), form.process.join(','), [...form.seenText].sort().join(',')].join(
    '|',
  );

describe('deconjugate', () => {
  // Ported from the upstream deconjugator tests.
  it.each([
    ['終わってしまった', '終わる'],
    ['わからない', 'わかる'],
    ['みて', 'みる'],
    ['作る', '作る'],
    ['なかった', 'ない'],
    ['選びださねば', '選びだす'],
    // Colloquial contractions: てしまう → ちゃう/ちまう/じゃう/じまう
    ['食べちゃった', '食べる'],
    ['飲んじゃった', '飲む'],
    ['食べちまった', '食べる'],
    ['飲んじまった', '飲む'],
    // Colloquial contractions: ていく → てく, ておく → とく
    ['食べてく', '食べる'],
    ['なってく', 'なる'],
    ['飲んでく', '飲む'],
    ['食べとく', '食べる'],
    ['飲んどく', '飲む'],
    // Colloquial contractions: conditional けりゃ/きゃ, ては → ちゃ, では → じゃ
    ['食べなくちゃ', '食べる'],
    ['食べなけりゃ', '食べる'],
    ['行かなきゃ', '行く'],
    // Colloquial contractions: slang negative んない, adjective ねえ/ねぇ
    ['わかんない', 'わかる'],
    ['つまんない', 'つまる'],
    ['すごくねえ', 'すごい'],
    ['でしょ', 'です'],
    ['でしょう', 'です'],
    ['行きまひょ', '行く'],
    // Na-adjective adnominal form (な is attributive, not casual request)
    ['和やかな', '和やか'],
    ['大切な', '大切'],
    ['静かな', '静か'],
  ])('finds the dictionary form of %s (%s)', (text, expected) => {
    expect(new Deconjugator().deconjugate(text).map((f) => f.text)).toContain(expected);
  });

  // Negative volitional まい reaches the verb of every godan class, not only く verbs, plus 来る (vk).
  it.each([
    ['書くまい', '書く', 'v5k'],
    ['読むまい', '読む', 'v5m'],
    ['言うまい', '言う', 'v5u'],
    ['待つまい', '待つ', 'v5t'],
    ['あるまい', 'ある', 'v5r'],
    ['話すまい', '話す', 'v5s'],
    ['来まい', '来る', 'vk'],
    ['こまい', 'くる', 'vk'],
  ])('reads %s as %s with まい', (text, expected, tag) => {
    const forms = new Deconjugator().deconjugate(text);
    expect(
      forms.some(
        (f) =>
          f.text === expected &&
          f.tags.at(-1) === tag &&
          (f.process.includes('negative volition/conjecture') || f.process.includes('mai')),
      ),
    ).toBe(true);
  });

  describe('Phase 2 rule fixes and false-positive guards', () => {
    it('reads 買ってきます and 行ってきます as 〜てくる, not 〜てく', () => {
      const bought = deconjugate('買ってきます').find((f) => f.text === '買う');
      expect(bought?.process).toContain('tekuru');
      expect(bought?.process).not.toContain('teku (teiku)');
      const going = deconjugate('行ってきます').find((f) => f.text === '行く');
      expect(going?.process).toContain('tekuru');
      expect(going?.process).not.toContain('teku (teiku)');
    });

    it('reads なさそう and よさそう as seemingness, not volitional', () => {
      expect(deconjugate('なさそう').find((f) => f.text === 'ない')?.process).toEqual(['seemingness']);
      expect(deconjugate('よさそう').find((f) => f.text === 'よい')?.process).toEqual(['seemingness']);
      // Does not fire on arbitrary adjectives.
      expect(deconjugate('高さそう').some((f) => f.text === '高い' && f.process.includes('seemingness'))).toBe(false);
    });

    it('reads bare 〜てくれ as imperative of くれる, keeping polite/past forms intact', () => {
      const imp = deconjugate('読んでくれ').find((f) => f.text === '読む');
      expect(imp?.process[0]).toBe('imperative');
      expect(imp?.process).toContain('do for me');
      const polite = deconjugate('読んでくれます').find((f) => f.text === '読む');
      expect(polite?.process[0]).toBe('polite');
      expect(polite?.process).toContain('do for me');
    });

    it('reads negative imperative 〜な with the plain verb class', () => {
      for (const [surface, expected, tag] of [
        ['行くな', '行く', 'v5k'],
        ['食べるな', '食べる', 'v1'],
        ['するな', 'する', 'vs-i'],
        ['来るな', '来る', 'vk'],
      ] as const) {
        const hit = deconjugate(surface).find((f) => f.text === expected && f.tags.at(-1) === tag);
        expect(hit?.process).toEqual(['negative imperative']);
      }
    });

    it('blocks irregular 行く 促音便 on other -く verbs and ゆく', () => {
      expect(deconjugate('もどって').some((f) => f.text === 'もどく')).toBe(false);
      expect(deconjugate('ゆった').some((f) => f.text === 'ゆく')).toBe(false);
      expect(deconjugate('ゆっちゃう').some((f) => f.text === 'ゆく')).toBe(false);
      // Real 行く / いく / 持ってった still pass.
      expect(deconjugate('行った').some((f) => f.text === '行く')).toBe(true);
      expect(deconjugate('持ってった').some((f) => f.text === '持つ')).toBe(true);
    });

    it('blocks impossible potentials on ある and すれる while keeping conditional ば', () => {
      expect(deconjugate('あれる').some((f) => f.text === 'ある')).toBe(false);
      expect(deconjugate('あれている').some((f) => f.text === 'ある')).toBe(false);
      expect(deconjugate('あれば').some((f) => f.text === 'ある')).toBe(true);
      expect(deconjugate('すれる').some((f) => f.text === 'する' && (f.tags.at(-1) ?? '').startsWith('vs'))).toBe(
        false,
      );
      expect(deconjugate('すれない').some((f) => f.text === 'する' && (f.tags.at(-1) ?? '').startsWith('vs'))).toBe(
        false,
      );
      expect(deconjugate('すれば').some((f) => f.text === 'する')).toBe(true);
    });

    it('rejects duplicate causative/continuous/preparatory chains and short-causative passive', () => {
      for (const [surface, base] of [
        ['見させさせる', '見る'],
        ['見させてさせる', '見る'],
        ['見ていている', '見る'],
        ['見てさせている', '見る'],
        ['見とけとく', '見る'],
        ['話さされる', '話す'],
        ['食べさされる', '食べる'],
      ] as const) {
        expect(deconjugate(surface).some((f) => f.text === base)).toBe(false);
      }
    });

    it('handles ichidan short causative, vs-s/vz causative, Kansai んかった and casual volitionals', () => {
      expect(deconjugate('開けさした').some((f) => f.text === '開ける' && f.tags.at(-1) === 'v1')).toBe(true);
      expect(deconjugate('開けささない').some((f) => f.text === '開ける' && f.tags.at(-1) === 'v1')).toBe(true);
      expect(deconjugate('察せさせる').find((f) => f.text === '察する')?.process).toEqual(['causative']);
      expect(deconjugate('信ぜさせる').some((f) => f.text === '信ずる' && f.tags.at(-1) === 'vz')).toBe(true);
      expect(deconjugate('食べんかった').some((f) => f.text === '食べる' && f.tags.at(-1) === 'v1')).toBe(true);
      expect(deconjugate('行かんかった').some((f) => f.text === '行く' && f.tags.at(-1) === 'v5k')).toBe(true);
      expect(deconjugate('食べましょっ').some((f) => f.text === '食べる' && f.tags.at(-1) === 'v1')).toBe(true);
      expect(deconjugate('食べましょっか').some((f) => f.text === '食べる' && f.tags.at(-1) === 'v1')).toBe(true);
      expect(deconjugate('行こっ').some((f) => f.text === '行く' && f.tags.at(-1) === 'v5k')).toBe(true);
      expect(deconjugate('行こっか').some((f) => f.text === '行く' && f.tags.at(-1) === 'v5k')).toBe(true);
    });

    it('supports kanji 過ぎる alongside kana すぎる on verbs and adjectives', () => {
      expect(deconjugate('食べ過ぎた').some((f) => f.text === '食べる' && f.process.includes('too much'))).toBe(true);
      expect(deconjugate('美し過ぎる').some((f) => f.text === '美しい' && f.process.includes('excess'))).toBe(true);
      expect(deconjugate('なさ過ぎる').some((f) => f.text === 'ない' && f.process.includes('excess'))).toBe(true);
      expect(deconjugate('静か過ぎる').some((f) => f.text === '静か' && f.process.includes('excess'))).toBe(true);
    });
  });

  it('is deterministic for the same input', () => {
    const deconjugator = new Deconjugator();
    const first = deconjugator.deconjugate('終わってしまった').map(formatForm);
    const second = deconjugator.deconjugate('終わってしまった').map(formatForm);
    expect(first).toEqual(second);
    // Also identical across instances, i.e. not just a cache hit.
    expect(new Deconjugator().deconjugate('終わってしまった').map(formatForm)).toEqual(first);
  });

  it('does not emit duplicate forms', () => {
    const keys = new Deconjugator().deconjugate('終わってしまった').map(formatForm);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it.each([
    ['終わってしまった', 200],
    ['食べさせられなかった', 250],
    ['読ませられなかった', 250],
  ])('stays bounded for %s (at most %i forms)', (text, maxForms) => {
    expect(new Deconjugator().deconjugate(text).length).toBeLessThanOrEqual(maxForms);
  });

  it('orders results by text length descending, then by code unit', () => {
    const texts = new Deconjugator().deconjugate('終わってしまった').map((f) => f.text);
    for (let i = 1; i < texts.length; i++) {
      const [prev, cur] = [texts[i - 1] as string, texts[i] as string];
      expect(prev.length > cur.length || (prev.length === cur.length && prev <= cur)).toBe(true);
    }
  });

  it('records rule labels outermost first for 食べました', () => {
    const form = deconjugate('食べました').find((f) => f.text === '食べる');
    expect(form?.process).toEqual(['past polite', '(infinitive)']);
    expect(form?.tags).toEqual(['uninflectable', 'stem-ren', 'v1']);
    expect(form?.seenText).toEqual(['食べました', '食べ', '食べる']);
    expect(form?.originalText).toBe('食べました');
  });

  it('records the full chain for 食べさせられたくなかった', () => {
    const form = deconjugate('食べさせられたくなかった').find((f) => f.text === '食べる');
    expect(form?.process).toEqual([
      'past',
      '(ka stem)',
      'negative',
      '(adverbial stem)',
      'want',
      '(infinitive)',
      'passive/potential',
      'causative',
    ]);
  });

  it('returns the input itself as the first-discovered, untagged form', () => {
    const initial = deconjugate('作る').find((f) => f.process.length === 0);
    expect(initial).toEqual({ text: '作る', originalText: '作る', tags: [], process: [], seenText: [] });
  });

  it('returns nothing for empty input', () => {
    expect(deconjugate('')).toEqual([]);
  });

  describe('growth guards', () => {
    // A rule that matches every form and lengthens it by one character, so only the guards stop the search.
    const growRule: DeconjugationRule = {
      type: 'stdrule',
      dec_end: ['あ'],
      con_end: [''],
      dec_tag: ['x'],
      con_tag: ['x'],
      detail: 'grow',
    };

    it('stops expanding forms more than MAX_TEXT_GROWTH_FROM_ORIGINAL characters longer than the input', () => {
      const input = 'い'.repeat(10);
      const forms = new Deconjugator({ rules: [growRule] }).deconjugate(input);
      // Forms up to input + 10 characters are expanded once more, so the longest emitted form is input + 11.
      expect(Math.max(...forms.map((f) => f.text.length))).toBe(input.length + MAX_TEXT_GROWTH_FROM_ORIGINAL + 1);
      expect(forms).toHaveLength(MAX_TEXT_GROWTH_FROM_ORIGINAL + 2);
    });

    it('stops expanding forms with more than input length + MAX_CHAIN_DEPTH_ABOVE_INPUT_LENGTH tags', () => {
      const input = 'い';
      const forms = new Deconjugator({ rules: [growRule] }).deconjugate(input);
      // Step k >= 1 carries k + 1 tags (con_tag plus one dec_tag per step); the first form over the limit is emitted
      // but not expanded. The text guard would allow 10 steps, so this one is the binding limit.
      const maxTags = input.length + MAX_CHAIN_DEPTH_ABOVE_INPUT_LENGTH + 1;
      expect(Math.max(...forms.map((f) => f.tags.length))).toBe(maxTags);
      // Steps 0 (the untagged input) through maxTags - 1.
      expect(forms).toHaveLength(maxTags);
    });
  });

  describe('cache', () => {
    it('evicts the older generation when capacity is exceeded', () => {
      const deconjugator = new Deconjugator({ maxCacheEntries: 3 });
      for (const text of [
        'わからない',
        'みて',
        'なかった',
        '終わってしまった',
        '食べる',
        '飲んだ',
        '走った',
        '書いた',
      ]) {
        deconjugator.deconjugate(text);
      }
      const stats = deconjugator.getCacheStats();
      expect(stats.evictions).toBeGreaterThan(0);
      expect(stats.stores).toBeGreaterThan(0);
    });

    it('tracks hits and misses', () => {
      const deconjugator = new Deconjugator({ maxCacheEntries: 10 });
      const first = deconjugator.deconjugate('わからない');
      const second = deconjugator.deconjugate('わからない');
      expect(second).toBe(first);
      const stats = deconjugator.getCacheStats();
      expect(stats.hits).toBeGreaterThan(0);
      expect(stats.misses).toBeGreaterThan(0);
      expect(stats.bfsCalls).toBe(1);
    });

    it('keeps a small cache by default, so the web app and the frequency job stay within their memory', () => {
      expect(new Deconjugator().getCacheStats().maxEntries).toBe(4_000);
    });

    it('does not cache inputs longer than 40 characters', () => {
      const deconjugator = new Deconjugator();
      deconjugator.deconjugate('あ'.repeat(41));
      expect(deconjugator.getCacheStats().stores).toBe(0);
    });
  });
});
