import { afterEach, describe, expect, it, vi } from 'vitest';
import * as internalProxy from '@lib/internalProxy';
import * as identifySvc from '@app/services/dictionary/identify';
import * as kanjiSvc from '@app/services/dictionary/kanji';
import * as pitchAudioSvc from '@app/services/dictionary/pitchAudio/audioUrl';
import {
  getDictionaryKanji,
  identifyDictionaryWord,
  resetDictionaryCaches,
} from '@app/controllers/dictionaryController';

function makeRespond() {
  let body: unknown;
  const respond = {
    with200: () => ({
      body: (b: unknown) => {
        body = b;
        return b;
      },
    }),
  };
  return { respond: respond as never, getBody: () => body };
}

describe('dictionaryController LRU caches', () => {
  afterEach(() => {
    resetDictionaryCaches();
    vi.restoreAllMocks();
  });

  it('caches identifyWord candidates across repeated calls and clears on resetDictionaryCaches', async () => {
    vi.spyOn(internalProxy, 'isInternalProxyRequest').mockReturnValue(true);
    const identifySpy = vi.spyOn(identifySvc, 'identifyWord').mockResolvedValue([
      {
        id: 'jmdict:1358280',
        headword: '食べる',
        reading: 'タベル',
        common: true,
        name: false,
        sourceId: '1358280',
        dictionary: 'jmdict',
        jlpt: 'N5',
        frequency: 10,
        forms: [{ text: '食べる', script: 'kanji', common: true }],
        entries: [],
      },
    ]);
    vi.spyOn(pitchAudioSvc, 'withPitchAudio').mockImplementation(async (_ds, _base, cands) => cands);

    const req = { headers: {} } as never;
    const res = {} as never;
    const next = vi.fn() as never;
    const r1 = makeRespond();
    await identifyDictionaryWord({ query: { lemma: '食べる', locale: 'en' } } as never, r1.respond, req, res, next);
    expect(identifySpy).toHaveBeenCalledTimes(1);

    const r2 = makeRespond();
    await identifyDictionaryWord({ query: { lemma: '食べる', locale: 'en' } } as never, r2.respond, req, res, next);
    expect(identifySpy).toHaveBeenCalledTimes(1);

    resetDictionaryCaches();
    const r3 = makeRespond();
    await identifyDictionaryWord({ query: { lemma: '食べる', locale: 'en' } } as never, r3.respond, req, res, next);
    expect(identifySpy).toHaveBeenCalledTimes(2);
  });

  it('caches kanjiCard results per character/locale/related and clears on resetDictionaryCaches', async () => {
    vi.spyOn(internalProxy, 'isInternalProxyRequest').mockReturnValue(true);
    const kanjiSpy = vi.spyOn(kanjiSvc, 'kanjiCard').mockResolvedValue({ character: '食' } as never);

    const req = { headers: {} } as never;
    const res = {} as never;
    const next = vi.fn() as never;
    const r1 = makeRespond();
    await getDictionaryKanji(
      { params: { character: '食' }, query: { locale: 'en', related: 'all' } } as never,
      r1.respond,
      req,
      res,
      next,
    );
    expect(kanjiSpy).toHaveBeenCalledTimes(1);

    const r2 = makeRespond();
    await getDictionaryKanji(
      { params: { character: '食' }, query: { locale: 'en', related: 'all' } } as never,
      r2.respond,
      req,
      res,
      next,
    );
    expect(kanjiSpy).toHaveBeenCalledTimes(1);

    // Different `related` mode is cached separately
    const r3 = makeRespond();
    await getDictionaryKanji(
      { params: { character: '食' }, query: { locale: 'en', related: 'short' } } as never,
      r3.respond,
      req,
      res,
      next,
    );
    expect(kanjiSpy).toHaveBeenCalledTimes(2);

    resetDictionaryCaches();
    const r4 = makeRespond();
    await getDictionaryKanji(
      { params: { character: '食' }, query: { locale: 'en', related: 'all' } } as never,
      r4.respond,
      req,
      res,
      next,
    );
    expect(kanjiSpy).toHaveBeenCalledTimes(3);
  });
});
