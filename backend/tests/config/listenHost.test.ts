import { describe, expect, it } from 'vitest';
import { listenHost } from '@config/listenHost';

describe('listenHost', () => {
  it('binds local development to loopback', () => {
    expect(listenHost('local')).toBe('127.0.0.1');
  });

  it('leaves development and production on the wildcard listen', () => {
    expect(listenHost('development')).toBeUndefined();
    expect(listenHost('production')).toBeUndefined();
  });
});
