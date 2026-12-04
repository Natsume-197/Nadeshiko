// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, test } from 'vitest';
import LevelRow from './LevelRow.vue';

const items = [
  { id: 'n5', label: 'N5', count: '673', to: '/vocabulary' },
  { id: 'n4', label: 'N4', count: '633', to: '/vocabulary?level=n4' },
  { id: 's12', label: '12', title: '12 strokes · 98', to: '/kanji?by=strokes&level=s12' },
];

function render(current = 'n4') {
  return mount(LevelRow, {
    props: { items, current, label: 'JLPT levels', testId: 'level' },
    global: {
      stubs: { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } },
    },
  });
}

describe('LevelRow', () => {
  test('renders one link per item, in its level colour, with its count', () => {
    const links = render().findAll('[data-testid="level"]');

    expect(links).toHaveLength(3);
    expect(links[0]?.attributes('href')).toBe('/vocabulary');
    expect(links[0]?.attributes('data-level')).toBe('n5');
    expect(links[0]?.text()).toBe('N5673');
    expect(links[0]?.find('.level-row__count').text()).toBe('673');
  });

  test('marks only the current item', () => {
    const links = render('n4').findAll('a');

    expect(links.map((link) => link.attributes('aria-current'))).toEqual([undefined, 'page', undefined]);
  });

  test('leaves the count out when there is none and keeps the tooltip', () => {
    const strokes = render().findAll('a')[2];

    expect(strokes?.find('.level-row__count').exists()).toBe(false);
    expect(strokes?.attributes('title')).toBe('12 strokes · 98');
  });

  test('names the row for screen readers', () => {
    expect(render().find('nav').attributes('aria-label')).toBe('JLPT levels');
  });
});
