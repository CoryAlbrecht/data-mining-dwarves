import { describe, expect, it } from 'vitest';
import { PACE_SIM } from './pace.ts';

describe('PACE_SIM defaults', () => {
  it('caps simulated runs at 24 hours (86400 seconds)', () => {
    expect(PACE_SIM.capSeconds).toBe(86_400);
  });
});
