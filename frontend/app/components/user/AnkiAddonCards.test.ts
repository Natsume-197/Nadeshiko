// @vitest-environment happy-dom
import type { AnkiCardsQuery } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ankiLink } from '../../../test/anki-addon-server';
import { studyI18n } from '../../../test/study-i18n';
import type { AnkiProfile } from '~/stores/anki';

vi.stubGlobal('useI18n', () => studyI18n);

import AnkiAddonCards from './AnkiAddonCards.vue';

const names = ankiLink().collection as NonNullable<ReturnType<typeof ankiLink>['collection']>;
const profile = (over: Partial<AnkiProfile> = {}) =>
  ({
    deck: 'Mining',
    model: 'Lapis',
    key: 'Expression',
    fields: [
      { key: 'Expression', value: '{word}' },
      { key: 'ExpressionReading', value: '{word-reading}' },
    ],
    ...over,
  }) as unknown as AnkiProfile;

let chosen: AnkiCardsQuery | null;
beforeEach(() => {
  chosen = null;
});

function form(props: Partial<InstanceType<typeof AnkiAddonCards>['$props']> = {}) {
  const wrapper = mount(AnkiAddonCards, {
    props: {
      names,
      modelValue: null,
      'onUpdate:modelValue': (cards: AnkiCardsQuery | null) => (chosen = cards),
      ...props,
    },
  });
  const at = (name: string) => wrapper.find(`[data-testid="anki-cards-${name}"]`);
  const deck = (name: string) =>
    wrapper
      .findAll('label')
      .find((label) => label.text() === name)
      ?.find('input') as ReturnType<typeof at>;
  const box = (name: string) => deck(name).element as HTMLInputElement;
  return { wrapper, at, deck, box };
}

describe('what is chosen before the reader touches anything', () => {
  test('nothing, when nothing is known of them', () => {
    const { at } = form();
    expect(chosen).toBeNull();
    // The field is guessed among those of every note type.
    expect((at('word').element as HTMLSelectElement).value).toBe('Expression');
  });

  test('the cards that their notes from here go to', () => {
    form({ profile: profile(), forWords: true });
    expect(chosen).toEqual({
      decksQuery: 'deck:"Mining" note:"Lapis" -is:new -is:suspended',
      wordField: 'Expression',
      readingField: 'ExpressionReading',
    });
  });

  test('a history also wants what they have not begun', () => {
    form({ profile: profile() });
    expect(chosen?.decksQuery).toBe('deck:"Mining" note:"Lapis"');
  });

  test('the same as the last time, even when it says no reading', () => {
    const saved = { decksQuery: '(deck:"Core" OR deck:"Mining") -is:new', wordField: 'Sentence', readingField: null };
    const { box } = form({ profile: profile(), saved });
    expect(chosen).toEqual(saved);
    expect([box('Core').checked, box('Mining').checked, box('Default').checked]).toEqual([true, true, false]);
  });

  test('without the decks and types that are gone from their Anki', () => {
    form({ saved: { decksQuery: 'deck:"Gone" note:"Old type"', wordField: 'Lost', readingField: 'Lost' } });
    expect(chosen).toBeNull();
    form({ saved: { decksQuery: '(deck:"Gone" OR deck:"Core")', wordField: 'Lost', readingField: 'Lost' } });
    expect(chosen).toEqual({ decksQuery: 'deck:"Core"', wordField: 'Expression', readingField: null });
  });
});

describe('choosing', () => {
  test('a deck brings the ones inside it, which can not be taken out', async () => {
    const { deck, box } = form();
    await deck('Mining').setValue(true);
    expect(chosen?.decksQuery).toBe('deck:"Mining"');
    expect([box('Mining › Old').checked, box('Mining › Old').disabled]).toEqual([true, true]);

    await deck('Mining').setValue(false);
    expect(chosen).toBeNull();
    expect([box('Mining › Old').checked, box('Mining › Old').disabled]).toEqual([false, false]);
  });

  test('another note type has other fields, and a field that it also has stays', async () => {
    const { at } = form({ profile: profile({ model: 'Basic', key: 'Back', fields: [] }) });
    expect(chosen).toMatchObject({ wordField: 'Back', readingField: null });
    await at('type').setValue('Lapis');
    expect(chosen).toEqual({
      decksQuery: 'deck:"Mining" note:"Lapis"',
      wordField: 'Expression',
      readingField: 'ExpressionReading',
    });
    await at('word').setValue('Sentence');
    await at('type').setValue('');
    expect(chosen).toMatchObject({ decksQuery: 'deck:"Mining"', wordField: 'Sentence' });
  });

  test('a search of their own is kept as they wrote it, until they pick a deck', async () => {
    const written = 'tag:japanese prop:ivl>20';
    const { at, deck } = form({ saved: { decksQuery: written, wordField: 'Front', readingField: null } });
    expect(chosen?.decksQuery).toBe(written);
    // Emptied to write another: it is still there to be written in.
    await at('written').setValue('');
    expect(chosen).toBeNull();
    await at('written').setValue('tag:n1');
    expect(chosen?.decksQuery).toBe('tag:n1');

    await deck('Core').setValue(true);
    expect(chosen?.decksQuery).toBe('deck:"Core"');
    expect(at('written').exists()).toBe(false);
  });
});

test('an Anki with nothing in it has nothing to choose', () => {
  form({ names: { decks: [], noteTypes: [] }, profile: profile() });
  expect(chosen).toBeNull();
});
