import { dwarfPrice, getDeviceModel, portCapacity, portSpeed, portTech, type DeviceKind, type PortState, type PortTechId } from '@dmd/shared';
import { formatBytes } from './format.ts';

/** Pads a list of cell labels with `empty` cells, or cuts it, to exactly `cells` entries. */
function padTo<T>(out: T[], cells: number, empty: () => T): T[] {
  while (out.length < cells) out.push(empty());
  return out.slice(0, cells);
}

const KIND: Record<DeviceKind, string> = { cpu: 'CPU', dram: 'RAM', storage: 'DISK', vram: 'VID', forge: 'fork' };

/** The space between a number and its byte unit, which Device labels drop: `80 kB` → `80kB`. */
const UNIT_SPACE = /(\d) ([kMGTPE]?B)\b/g;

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
  /** `cell-fork-mark` draws fork()'s ⑂ big; `cell-unaffordable` dims a price the player is short of. */
  classes: string[];
}

/** What fork()'s labels depend on: the dwarves bought so far set the price, the player's bytes dim it. */
export interface ForkWallet {
  dwarvesBought: number;
  bytes: number;
}

const deviceLabel = (text: string, ...classes: string[]): DeviceLabel => ({ text, classes });
const noDeviceLabel = () => deviceLabel('');

/**
 * A Device's label cells, in reading order: the kind first, then the model spread over the
 * remaining cells. E.g. a 2×2 CPU → ["CPU", "4004"]; a 3×3 floppy → ["DISK", "5¼″", "360kB", "FD"…].
 * When there are more words than cells, the last cell takes the rest joined by spaces, and the
 * cell wraps them across lines: a 2-label-cell 8″ 80 kB Floppy → ["DISK", "8″ 80kB FD"].
 * fork() instead shows ⑂, drawn big, then the price of the next dwarf given `wallet` (["⑂", "63B"]),
 * dimmed while the player's bytes are short of it.
 */
export function deviceLabels(model: string, cells: number, wallet: ForkWallet = { dwarvesBought: 0, bytes: Infinity }): DeviceLabel[] {
  const m = getDeviceModel(model);
  if (m.kind === 'forge') {
    const price = dwarfPrice(wallet.dwarvesBought);
    const text = formatBytes(price).replace(UNIT_SPACE, '$1$2');
    const out = [deviceLabel('⑂', 'cell-fork-mark'), wallet.bytes < price ? deviceLabel(text, 'cell-unaffordable') : deviceLabel(text)];
    return padTo(out, cells, noDeviceLabel);
  }
  let name = m.name;
  for (const [re, to] of SHORTEN) name = name.replace(re, to);
  const words = name.trim().split(/\s+/);
  const out = [KIND[m.kind]];
  const room = cells - 1;
  // One word per cell; if there are more words than cells, the last cell takes the rest, spaced.
  for (const word of words) {
    if (out.length - 1 < room) out.push(word);
    else out[out.length - 1] = `${out.at(-1)} ${word}`;
  }
  return padTo(out.map((t) => deviceLabel(t)), cells, noDeviceLabel);
}

/** Short Port technology names for the port's label cells, by technology id. */
const PORT_TECH_SHORT: Record<PortTechId, string> = {
  'net:serial': 'RS-232',
  'net:ethernet-1m': '1Mb ETH',
  'net:token-ring-2m': 'TOKEN',
  'net:ethernet-10m': '10BASE-T',
  'net:fast-ethernet': 'FAST ETH',
  'net:gigabit': 'GbE',
};

/**
 * One label cell of a dug-out port: its lines of text, top to bottom, and whether it's drawn big.
 * Port capacity and max Level cells are big; the technology name and speed are not.
 */
export interface PortLabel {
  lines: string[];
  big: boolean;
}

/** A port label cell drawn small: the technology name, speed or `USB`. */
export const smallLabel = (...lines: string[]): PortLabel => ({ lines, big: false });
/** A port label cell drawn big: Port capacity and max Level. */
export const bigLabel = (...lines: string[]): PortLabel => ({ lines, big: true });
/** A port cell with no label text. */
export const noLabel = (): PortLabel => smallLabel();

/**
 * A dug-out Network port's label cells, left to right, by port width:
 * 2 → [tech, "in use/Port capacity" over "≤Lmax"]; 3 → [tech, "in use/Port capacity", "≤Lmax"];
 * 4 → [tech, speed, "in use/Port capacity", "≤Lmax"]. Port capacity and max Level are big.
 */
export function portLabels(port: PortState, cells: number): PortLabel[] {
  const tech = portTech(port.tech);
  const name = smallLabel(PORT_TECH_SHORT[tech.id]);
  const use = `${port.passed}/${portCapacity(port.level)}`;
  const max = `≤L${tech.maxDwarfLevel}`;
  const out =
    cells <= 2 ? [name, bigLabel(use, max)]
    : cells === 3 ? [name, bigLabel(use), bigLabel(max)]
    : [name, smallLabel(portSpeed(port)), bigLabel(use), bigLabel(max)];
  return padTo(out, cells, noLabel);
}
