import { describe, expect, it } from 'vitest';
import { speedFromQuery } from './simulationAdapters.ts';

describe('speedFromQuery: the dev fast-forward a page asks for', () => {
  it('reads ?speed=N in a dev build', () => {
    expect(speedFromQuery('?speed=20', true)).toBe(20);
  });

  it('runs at 1 with no speed, or one that is not a positive number', () => {
    expect(speedFromQuery('', true)).toBe(1);
    expect(speedFromQuery('?speed=fast', true)).toBe(1);
    expect(speedFromQuery('?speed=-3', true)).toBe(1);
  });

  it('always runs at 1 in production', () => {
    expect(speedFromQuery('?speed=20', false)).toBe(1);
  });
});
