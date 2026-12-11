import type { BugId } from './bugs.ts';

/**
 * What breaking a bit-rock gives you. `chip` is any chip id (device model, Comm Port Technology, special).
 * An encrypted bit-rock's chip stack comes with `bytes` as well.
 */
export type Loot = { kind: 'bytes'; amount: number } | { kind: 'chip'; chip: string; count: number; bytes?: number };

/** What a cell of a Device does when tapped. */
export type DeviceRole = 'collect' | 'upgrade' | 'label';

/** A Bug hiding in a bit-rock: what it will be once the rock breaks. */
export interface HiddenBug {
  species: BugId;
  level: number;
  /** The chip it pays when defeated. */
  chip: string;
}

/**
 * A cell in a Mine. Bit-rocks have a Level, a size in bytes, and `remaining` bytes that dwarves
 * chip down to 0. Device cells point at a Device; the Device holds the shared state.
 */
export type Block =
  /** A hole: empty, walkable. Mined-out cells become holes too. */
  | { kind: 'empty' }
  /** Loot left by a broken bit-rock. Picked up by tapping it or walking a dwarf onto it. */
  | { kind: 'item'; loot: Loot }
  /**
   * A bit-rock. `bug` is a Bug hiding in it: invisible until the rock breaks, when it appears in
   * this cell, stunned, standing on the rock's loot.
   */
  | { kind: 'rock'; level: number; size: number; remaining: number; loot: Loot; encrypted?: boolean; bug?: HiddenBug }
  /**
   * A Bug (GLOSSARY.md): one of the roster's `species`, at its own `level`. A `stunned` Bug skips
   * its next move. `chip` is the chip it pays when defeated (a Bug migrated from a save made
   * before Bugs carried a chip has none). `item` is the loot of the rock it hid in, lying under it until the Bug
   * leaves the cell.
   */
  | { kind: 'bug'; species: BugId; level: number; revealed: boolean; stunned: boolean; chip?: string; item?: Loot }
  /** One cell of a Device's footprint. `label` numbers the label cells in reading order. */
  | { kind: 'device'; device: number; role: DeviceRole; label: number };

/** A bit-rock cell. */
export type RockBlock = Extract<Block, { kind: 'rock' }>;

/** A Bug cell, revealed or not. */
export type BugBlock = Extract<Block, { kind: 'bug' }>;

/** True when `b` is a Bug the player can see: one that has left its rock. */
export function isRevealedBug(b: Block | undefined): b is BugBlock {
  return b?.kind === 'bug' && b.revealed;
}

/** A Device mounted against a side of the Mine. Its footprint cells are `device` blocks. */
export interface DeviceDef {
  id: number;
  model: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** fork() starts uncovered; everything else starts buried. */
  buried: boolean;
  /** Hardness while buried: the Mine's second-hardest rock Level. */
  level: number;
  size: number;
  /**
   * The Level this Device starts at once uncovered (absent: Level 1). A Level belongs to the Device
   * in its Mine, not to its model (ADR 0008). Generated Mines leave it out for now; Campaigns can
   * set it. fork() ignores it: its Level is game-wide.
   */
  startLevel?: number;
}

/** The way on: a stretch of the top Wall. */
export interface ExitDef {
  kind: 'port' | 'usb';
  /** First column of the stretch. */
  x: number;
  width: number;
  /** Hardness: the Mine's hardest rock Level. */
  level: number;
  size: number;
}

/** How a level is drawn. Themes are skins only: they never change the rules. */
export type LevelStyle = 'crt' | 'classic';

/** Characters a Theme draws with. Everything in the Basic Multilingual Plane, no emoji. */
export interface LevelGlyphs {
  /** Bit-rock glyphs from untouched to nearly dug out. */
  rock: string[];
  encrypted: string[];
  item: string;
  /** Dwarf frames: [0] is idle; while mining it cycles through all of them. */
  dwarf: string[];
  /** Wall pieces: horizontal, vertical, corners (top-left, top-right, bottom-left, bottom-right). */
  wall: { h: string; v: string; tl: string; tr: string; bl: string; br: string };
  /** Ends of a port/Entry stretch of wall, and its fill when buried / open. */
  gapL: string;
  gapR: string;
  portBuried: string;
  portOpen: string;
  /** Device spots: collect, fork()'s spawn, upgrade. */
  collect: string;
  spawn: string;
  upgrade: string;
}

export interface LevelTheme {
  name: string;
  style: LevelStyle;
  glyphs: LevelGlyphs;
  /** CSS colors the client applies to the mine for this level. */
  palette: { rock: string; rockDark: string; accent: string };
  /** Optional server-hosted art for the level (relative to the API origin). */
  tilesetUrl?: string;
}

export interface MineDef {
  depth: number;
  /** Which LAN this Mine belongs to (0-based) and its position in it. */
  lan: number;
  lanIndex: number;
  seed: number;
  width: number;
  height: number;
  /** Column of the Entry in the bottom Wall. */
  entry: number;
  /** Row-major, length === width * height. */
  blocks: Block[];
  devices: DeviceDef[];
  exit: ExitDef;
  theme: LevelTheme;
}

export interface LeaderboardEntry {
  playerName: string;
  depth: number;
  bytesMined: number;
  submittedAt: string;
}

export interface LeaderboardSubmission {
  playerName: string;
  depth: number;
  bytesMined: number;
}

export type StoreItemKind = 'cosmetic' | 'booster';

export interface StoreItem {
  id: string;
  name: string;
  description: string;
  kind: StoreItemKind;
  /** Price in bytes — in-game currency only. There is no real-money path. */
  price: number;
}

export interface PurchaseRequest {
  itemId: string;
  /** Client-reported balance. TODO: replace with a server-held wallet. */
  balance: number;
}

export type PurchaseResponse =
  | { ok: true; item: StoreItem; balance: number }
  | { ok: false; error: string };
