import {
  commPortBandwidthOf,
  commPortCapacityOf,
  commPortTech,
  dwarfPrice,
  getDeviceModel,
  type CommPortState,
  type CommPortTech,
  type DeviceKind,
} from '@dmd/shared';
import { formatBytes } from './format.ts';

/** Pads a list of cell labels with `empty` cells, or cuts it, to exactly `cells` entries. */
function padTo<T>(out: T[], cells: number, empty: () => T): T[] {
  while (out.length < cells) out.push(empty());
  return out.slice(0, cells);
}

const KIND: Record<DeviceKind, string> = { cpu: 'CPU', dram: 'RAM', storage: 'DISK', vram: 'VID', coprocessor: 'COPRO', forge: 'fork' };

/** The space between a number and its byte unit, which model names on Device labels drop: `80 kB` → `80kB`. */
const UNIT_SPACE = /(\d) ([kMGTPE]?B)\b/g;

/** Above this number (in its unit) fork()'s price keeps one decimal, so "896.8" fits a cell's width. */
const PRICE_ONE_DECIMAL_ABOVE = 200;

/** Words a model name doesn't need on its label cells, and short forms for the rest. */
const SHORTEN: [RegExp, string][] = [
  [/\s*(CPU|DRAM|VRAM)\b/g, ''],
  [/\s*Floppy\b/g, ' FD'],
  [/\s*Hard Drive\b/g, ' HD'],
  [/\s*Zip Disk\b/g, ' ZIP'],
  [UNIT_SPACE, '$1$2'],
];

/** What a Device's label cell draws: its text, and the classes that style it. */
export interface DeviceLabel {
  text: string;
  /** `cell-device-mark` draws a Device kind mark big (웃, ⚙, ⛮, ▤, ▦); `cell-device-mark-square` skips the 2× stretch on already-square marks; `cell-device-mark-small` scales up half-size square Unifont marks uniformly without horizontal stretch; `cell-unaffordable` dims a price the player is short of. */
  classes: string[];
}

/** What fork()'s labels depend on: the dwarves bought so far set the price, the player's bytes dim it. */
export interface ForkWallet {
  dwarvesBought: number;
  bytes: number;
}

const deviceLabel = (text: string, ...classes: string[]): DeviceLabel => ({ text, classes });
const noDeviceLabel = () => deviceLabel('');

/** Producing Device kinds whose first label cell is a full-cell mark rather than small text. */
const KIND_MARK: Partial<Record<DeviceKind, DeviceLabel>> = {
  cpu: deviceLabel('⚙', 'cell-device-mark', 'cell-device-mark-square'),
  coprocessor: deviceLabel('⛮', 'cell-device-mark', 'cell-device-mark-square'),
  dram: deviceLabel('▤', 'cell-device-mark', 'cell-device-mark-small'),
  vram: deviceLabel('▦', 'cell-device-mark', 'cell-device-mark-small'),
};

/**
 * A Device's label cells, in reading order: the kind first, then the model spread over the
 * remaining cells. E.g. a 2×2 CPU → ["⚙", "4004"]; a 2×2 coprocessor → ["⛮", "8087 FPU"];
 * a 2×2 DRAM → ["▤", "64kB"]; a 2×2 VRAM → ["▦", "16kB CGA"];
 * a 3×3 floppy → ["DISK", "5¼″", "360kB", "FD"…].
 * When there are more words than cells, the last cell takes the rest joined by spaces, and the
 * cell wraps them across lines: a 2-label-cell 8″ 80 kB Floppy → ["DISK", "8″ 80kB FD"].
 * fork() instead shows 웃, drawn big, then the price of the next dwarf given `wallet` (["웃", "63 B"]),
 * dimmed while the player's bytes are short of it. The price keeps its space before the unit, so a
 * wide one wraps in its cell ("93.87" over "kB"); other Devices drop it (`UNIT_SPACE`). Above
 * `PRICE_ONE_DECIMAL_ABOVE` of a unit it keeps one decimal, not two ("896.8 kB").
 */
export function deviceLabels(model: string, cells: number, wallet: ForkWallet = { dwarvesBought: 0, bytes: Infinity }): DeviceLabel[] {
  const m = getDeviceModel(model);
  if (m.kind === 'forge') {
    const price = dwarfPrice(wallet.dwarvesBought);
    const text = formatBytes(price, { oneDecimalAbove: PRICE_ONE_DECIMAL_ABOVE });
    const out = [deviceLabel('웃', 'cell-device-mark', 'cell-device-mark-square'), wallet.bytes < price ? deviceLabel(text, 'cell-unaffordable') : deviceLabel(text)];
    return padTo(out, cells, noDeviceLabel);
  }
  let name = m.name;
  for (const [re, to] of SHORTEN) name = name.replace(re, to);
  const words = name.trim().split(/\s+/);
  const first = KIND_MARK[m.kind] ?? deviceLabel(KIND[m.kind]);
  const rest: string[] = [];
  const room = cells - 1;
  // One word per cell; if there are more words than cells, the last cell takes the rest, spaced.
  for (const word of words) {
    if (rest.length < room) rest.push(word);
    else if (rest.length > 0) rest[rest.length - 1] = `${rest.at(-1)} ${word}`;
  }
  return padTo([first, ...rest.map((t) => deviceLabel(t))], cells, noDeviceLabel);
}

/**
 * A Comm Port Technology's short name for the port's label cell, one string per line: its ladder
 * file's `label` (the Ethernet and Token Ring ones have one), else `RS-232` over its bit rate (its
 * speed), as for a Serial technology.
 */
function techShortName(tech: CommPortTech): string[] {
  return tech.label === undefined ? ['RS-232', tech.speed] : [tech.label];
}

/**
 * One label cell of a dug-out port: its lines of text, top to bottom, and whether it's drawn big.
 * Comm port capacity and Bandwidth cells are big; the technology name and speed are not.
 */
export interface PortLabel {
  lines: string[];
  big: boolean;
}

/** A port label cell drawn small: the technology name, speed or `USB`. */
export const smallLabel = (...lines: string[]): PortLabel => ({ lines, big: false });
/** A port label cell drawn big: Comm port capacity and Bandwidth. */
export const bigLabel = (...lines: string[]): PortLabel => ({ lines, big: true });
/** A port cell with no label text. */
export const noLabel = (): PortLabel => smallLabel();

/**
 * A dug-out Comm port's label cells, left to right, by port width:
 * 2 → [tech, "in use/capacity" over "≤L<Bandwidth>"]; 3 → [tech, "in use/capacity", "≤L<Bandwidth>"];
 * 4 → [tech, speed, "in use/capacity", "≤L<Bandwidth>"]. Capacity and Bandwidth are big.
 */
export function portLabels(port: CommPortState, cells: number): PortLabel[] {
  const tech = commPortTech(port.tech);
  const name = smallLabel(...techShortName(tech));
  const use = `${port.passed}/${commPortCapacityOf(port)}`;
  const bandwidth = `≤L${commPortBandwidthOf(port)}`;
  const out =
    cells <= 2 ? [name, bigLabel(use, bandwidth)]
    : cells === 3 ? [name, bigLabel(use), bigLabel(bandwidth)]
    : [name, smallLabel(tech.speed), bigLabel(use), bigLabel(bandwidth)];
  return padTo(out, cells, noLabel);
}
