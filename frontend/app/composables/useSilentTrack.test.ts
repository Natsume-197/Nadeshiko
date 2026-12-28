// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { useSilentTrack } from './useSilentTrack';

/** What the track was told, and whether it is quiet now. */
let said: string[];
let track: HTMLMediaElement;
let paused: boolean;
const isOn = ref(false);
const onStopped = vi.fn();

beforeEach(() => {
  said = [];
  paused = true;
  isOn.value = false;
  onStopped.mockClear();
  vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(() => paused);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async function (this: HTMLMediaElement) {
    track = this;
    paused = false;
    said.push(`play ${this.loop ? 'over and over' : 'once'}`);
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {
    paused = true;
    said.push('pause');
  });
});
const start = () => mount({ template: '<p />', setup: () => useSilentTrack(() => isOn.value, onStopped) });

it('plays as soon as the list does, and stops with it', () => {
  const wrapper = start();
  expect(said).toEqual([]);

  // Before anything else runs: on an iPhone it only counts within the tap.
  isOn.value = true;
  expect(said).toEqual(['play over and over']);
  isOn.value = false;
  track.dispatchEvent(new Event('pause'));
  expect(said).toEqual(['play over and over', 'pause']);
  expect(onStopped).not.toHaveBeenCalled();

  isOn.value = true;
  wrapper.unmount();
  expect(said.at(-1)).toBe('pause');
});

it('tells when the phone stops it, and not when one list follows another', () => {
  start();
  isOn.value = true;
  isOn.value = false;
  isOn.value = true;
  track.dispatchEvent(new Event('pause'));
  expect(onStopped).not.toHaveBeenCalled();

  // The headphones come off.
  paused = true;
  track.dispatchEvent(new Event('pause'));
  expect(onStopped).toHaveBeenCalledOnce();
});
