import { describe, expect, it } from 'vitest';
import { commPortTechAt, ladder, type CommPortState } from '@dmd/shared';
import { deviceLabels, labelCell, portLabels } from './labels.ts';

const port = (p: Partial<CommPortState> = {}): CommPortState => ({ tech: commPortTechAt(0), level: 1, duplex: false, passed: 0, ...p });

describe('deviceLabels', () => {
  const texts = (...args: Parameters<typeof deviceLabels>) => deviceLabels(...args).map((l) => l.text);

  it('puts the kind first, then one model word per cell', () => {
    expect(texts('storage:8-80-kb-floppy', 4)).toEqual(['DISK', '8″', '80kB', 'FD']);
  });

  it('joins the leftover words in the last cell with spaces, so the cell can wrap them', () => {
    expect(texts('storage:8-80-kb-floppy', 2)).toEqual(['DISK', '8″ 80kB FD']);
  });

  it("gives fork() 🯅 and the next dwarf's price, with a space before the unit so it can wrap", () => {
    expect(texts('fork', 2)).toEqual(['🯅', '50 B']);
    expect(texts('fork', 2, { dwarvesBought: 1, bytes: 1e9 })).toEqual(['🯅', '63 B']);
    expect(texts('fork', 2, { dwarvesBought: 14, bytes: 1e9 })).toEqual(['🯅', '1.11 kB']);
    expect(texts('fork', 2, { dwarvesBought: 33, bytes: 1e9 })).toEqual(['🯅', '77.04 kB']);
    // Above 200 of a unit the price keeps one decimal, so the number fits a cell's width.
    expect(texts('fork', 2, { dwarvesBought: 44, bytes: 1e9 })).toEqual(['🯅', '896.8 kB']);
  });

  it("draws fork()'s 🯅 big and square, and dims its price only while the player can't afford it", () => {
    expect(deviceLabels('fork', 3, { dwarvesBought: 0, bytes: 50 }).map((l) => l.classes)).toEqual([['cell-device-mark', 'cell-device-mark-square'], [], []]);
    expect(deviceLabels('fork', 2, { dwarvesBought: 0, bytes: 49 }).map((l) => l.classes)).toEqual([['cell-device-mark', 'cell-device-mark-square'], ['cell-unaffordable']]);
    expect(deviceLabels('fork', 2, { dwarvesBought: 1, bytes: 50 })[1]!.classes).toEqual(['cell-unaffordable']);
  });

  it('labels coprocessors with ⛮ and CPUs with ⚙ as square full-cell marks', () => {
    expect(texts('coprocessor:8087-fpu', 2)).toEqual(['⛮', '8087 FPU']);
    expect(texts('coprocessor:8087-fpu', 3)).toEqual(['⛮', '8087', 'FPU']);
    expect(deviceLabels('coprocessor:8087-fpu', 3).map((l) => l.classes)).toEqual([
      ['cell-device-mark', 'cell-device-mark-square'],
      [],
      [],
    ]);
    const firstCpu = ladder('cpu')[0]!;
    expect(texts(firstCpu.id, 2)).toEqual(['⚙', firstCpu.name.replace(/\s+CPU$/, '')]);
    expect(deviceLabels(firstCpu.id, 2).map((l) => l.classes)).toEqual([
      ['cell-device-mark', 'cell-device-mark-square'],
      [],
    ]);
  });

  it('labels DRAM with ▤ and VRAM with ▦ as small square full-cell marks', () => {
    expect(texts('dram:64-kb-dram', 2)).toEqual(['▤', '64kB']);
    expect(deviceLabels('dram:64-kb-dram', 2).map((l) => l.classes)).toEqual([
      ['cell-device-mark', 'cell-device-mark-small'],
      [],
    ]);
    expect(texts('vram:16-kb-cga-vram', 2)).toEqual(['▦', '16kB CGA']);
    expect(deviceLabels('vram:16-kb-cga-vram', 2).map((l) => l.classes)).toEqual([
      ['cell-device-mark', 'cell-device-mark-small'],
      [],
    ]);
  });

  it("never marks or dims non-mark producing Devices' labels", () => {
    expect(deviceLabels('storage:8-80-kb-floppy', 2, { dwarvesBought: 0, bytes: 0 }).map((l) => l.classes)).toEqual([[], []]);
  });
});

describe('portLabels', () => {
  it('stacks Serial speed in cell 1 and capacity over Bandwidth in cell 2 on a 2-wide port', () => {
    expect(portLabels(port(), 2)).toEqual([labelCell('RS-232', '300 bps'), labelCell('0/1', '≤L1')]);
  });

  it('shows labeled tech and stacked capacity over Bandwidth on a 2-wide port', () => {
    expect(portLabels(port({ tech: 'comm:gigabit', level: 3, passed: 2 }), 2)).toEqual([
      labelCell('GbE'),
      labelCell('2/5', '≤L10'),
    ]);
  });

  it('lays out a 3-wide Serial port as RS-232, speed, and stacked capacity over Bandwidth', () => {
    expect(portLabels(port(), 3)).toEqual([labelCell('RS-232'), labelCell('300 bps'), labelCell('0/1', '≤L1')]);
    expect(portLabels(port({ tech: 'comm:serial-19200' }), 3).slice(0, 2)).toEqual([
      labelCell('RS-232'),
      labelCell('19.2 kbps'),
    ]);
  });

  it('lays out a 3-wide labeled port as tech, speed, and stacked capacity over Bandwidth', () => {
    expect(portLabels(port({ tech: 'comm:gigabit', level: 3, passed: 2 }), 3)).toEqual([
      labelCell('GbE'),
      labelCell('1 Gbps'),
      labelCell('2/5', '≤L10'),
    ]);
  });

  it('lays out a 4-wide Serial port without duplicating speed in cell 1', () => {
    expect(portLabels(port(), 4)).toEqual([
      labelCell('RS-232'),
      labelCell('300 bps'),
      labelCell('0/1'),
      labelCell('≤L1'),
    ]);
  });

  it('lays out a 4-wide labeled port across all four cells', () => {
    // Gigabit is tier 6: at Level 3, capacity floor(11 / 2) = 5 and Bandwidth floor(7 · 1.25²) = 10.
    expect(portLabels(port({ tech: 'comm:gigabit', level: 3, passed: 2 }), 4)).toEqual([
      labelCell('GbE'),
      labelCell('1 Gbps'),
      labelCell('2/5'),
      labelCell('≤L10'),
    ]);
  });

  it('keeps Comm port capacity first on top when the count runs to two digits', () => {
    // Tier 0 at Level 18: capacity floor(20 / 2) = 10, Bandwidth floor(1.25^17) = 44.
    expect(portLabels(port({ level: 18, passed: 10 }), 2)[1]).toEqual(labelCell('10/10', '≤L44'));
  });
});
