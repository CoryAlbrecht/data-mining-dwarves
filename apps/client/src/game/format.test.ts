import { describe, expect, it } from 'vitest';
import { formatBytes, formatDuration } from './format.ts';

describe('formatBytes', () => {
  it('uses 1024-based units', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(2.5)).toBe('2.5 B');
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(1536)).toBe('1.5 kB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3 MB');
  });

  it('keeps one decimal, not two, for a number above oneDecimalAbove', () => {
    expect(formatBytes(896.83 * 1024, { oneDecimalAbove: 200 })).toBe('896.8 kB');
    expect(formatBytes(200.25 * 1024, { oneDecimalAbove: 200 })).toBe('200.3 kB');
    expect(formatBytes(199.99 * 1024, { oneDecimalAbove: 200 })).toBe('199.99 kB');
    expect(formatBytes(512.04 * 1024, { oneDecimalAbove: 200 })).toBe('512 kB');
    expect(formatBytes(1023, { oneDecimalAbove: 200 })).toBe('1023 B');
    expect(formatBytes(896.83 * 1024)).toBe('896.83 kB');
  });
});

describe('formatDuration', () => {
  it('formats seconds, minutes, and hours', () => {
    expect(formatDuration(30)).toBe('30s');
    expect(formatDuration(60)).toBe('1m');
    expect(formatDuration(95)).toBe('1m 35s');
    expect(formatDuration(3960)).toBe('1h 6m');
  });
});
