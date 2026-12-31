import type { Component } from 'vue';
import { vi } from 'vitest';

/** The pieces of the study pages by the names that Nuxt gives them, for the tests that mount several as they are. The
 * lines of a menu are a double: they lead to pages of Nuxt. */
const files = import.meta.glob<Component>(
  [
    '../app/components/study/{Amount,Area,Bars,Default,Group,Heat,Line,MovedDays,Panel,PlusMark,PlusNote,Radio,SearchBox,Segments,SelectOther}.vue',
    '../app/components/study/{Slider,Stepper,Switch,Window}.vue',
    '../app/components/study/{card,cards,decks,history,home,import,new,rounds,settings,source,stats}/*.vue',
  ],
  { eager: true, import: 'default' },
);
const nameOf = (path: string) =>
  path
    .replace(/^.*components\/|\.vue$/g, '')
    .split('/')
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join('');
export const studyComponents = Object.fromEntries(
  Object.entries(files).map(([path, component]) => [nameOf(path), component]),
);

/** Doubles for what draws over the page, which shows all of it at once: the lines of a menu are always there. */
export const studyStubs = {
  UiBaseIcon: true,
  NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
  CommonBaseModal: { props: ['open'], template: '<div v-if="open" role="dialog"><slot /></div>' },
  StudyMoreMenu: { props: ['testId'], template: '<div :data-testid="testId"><slot name="button" /><slot /></div>' },
  StudyMenuItem: {
    props: ['text', 'to', 'end'],
    template: '<a v-if="to" :href="to">{{ text }} {{ end }}</a><button v-else type="button">{{ text }}</button>',
  },
  /** One of the browser, to choose from it by what the reader reads: what is part of Plus says so. */
  StudySelect: {
    props: ['modelValue', 'options', 'name', 'testId'],
    emits: ['update:modelValue'],
    template: `<select :aria-label="name" :data-testid="testId" :data-value="modelValue" @change="$emit('update:modelValue', options[$event.target.selectedIndex].value)">
      <option v-for="option in options" :key="option.value" :selected="option.value === modelValue">{{ option.label }}{{ option.plus ? ' (Plus)' : '' }}</option></select>`,
  },
};

/** Gives a test what Nuxt imports by itself, as it is: all that these files have. */
export function importedByNuxt(...modules: object[]): void {
  for (const module of modules) for (const [name, value] of Object.entries(module)) vi.stubGlobal(name, value);
}
