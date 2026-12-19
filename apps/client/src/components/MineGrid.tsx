import type { ReadonlySignal } from '@preact/signals-react';
import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import { CLOCK, type Glyph as GlyphDef } from '@dmd/shared';
import { floaterStyle } from '../game/floater.ts';
import type { PortLabel } from '../game/labels.ts';
import { mineView, type BarView, type CellView, type DeviceView, type Footprint } from '../game/mineView.ts';
import { tapCell, tapExit } from '../state/actions.ts';
import { endDrain } from '../state/simulation.ts';
import { frame } from '../state/clock.ts';
import type { LevelState } from '../state/world.ts';
import { DwarfToken } from './DwarfToken.tsx';
import { useFrozenTitle } from './frozenTitle.ts';
import { Glyph } from './Glyph.tsx';

function Wall({ glyph, className = '', ...rest }: { glyph: GlyphDef } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={`wall ${className}`} {...rest}>
      <Glyph glyph={glyph} />
    </div>
  );
}

/**
 * A dug-out port cell's label: one line, or two stacked. --chars (the longest line) shrinks the
 * text to fit across the cell; big cells (Comm port capacity, Bandwidth) get a larger size.
 */
function PortLabelText({ label: { lines, big } }: { label: PortLabel }) {
  const chars = Math.max(big ? 3 : 4, ...lines.map((l) => l.length));
  const cls = ['glyph', 'port-label', big && 'port-label-big', lines.length > 1 && 'port-label-stack'].filter(Boolean).join(' ');
  return (
    <span className={cls} style={{ '--chars': chars } as CSSProperties}>
      {lines.map((l, i) => <span key={i}>{l}</span>)}
    </span>
  );
}

/**
 * One Mine: the grid of cells framed by its Wall, with the port above and the Entry below. The
 * grid itself reads no game state; each cell, port cell, Device and the port's dig bar reads its
 * own view signal from mineView(), so a change redraws only the parts it touches.
 */
export function MineGrid({ lvl }: { lvl: LevelState }) {
  const { def } = lvl;
  const { width, height, depth } = def;
  const g = def.theme.glyphs;
  const view = mineView(lvl);
  const inPort = (x: number) => x >= def.exit.x && x < def.exit.x + def.exit.width;

  const cells: ReactNode[] = [];

  // ── Top Wall, with the port's stretch ──
  for (let x = -1; x <= width; x++) {
    if (x >= 0 && x < width && inPort(x)) {
      cells.push(<PortCell key={`t${x}`} view={view.port(x)} depth={depth} />);
    } else {
      let glyph = x === -1 ? g.wall.tl : x === width ? g.wall.tr : g.wall.h;
      if (x >= 0 && x < width) {
        if (x === def.exit.x - 1) glyph = g.gapL;
        if (x === def.exit.x + def.exit.width) glyph = g.gapR;
      }
      cells.push(<Wall key={`t${x}`} glyph={glyph} />);
    }
  }

  // ── Rows ──
  for (let y = 0; y < height; y++) {
    cells.push(<Wall key={`l${y}`} glyph={g.wall.v} />);
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      cells.push(<Cell key={i} view={view.cell(i)} depth={depth} i={i} frames={g.dwarf} />);
    }
    cells.push(<Wall key={`r${y}`} glyph={g.wall.v} />);
  }

  // ── Bottom Wall, with the Entry ──
  for (let x = -1; x <= width; x++) {
    let glyph = x === -1 ? g.wall.bl : x === width ? g.wall.br : g.wall.h;
    if (x >= 0 && x < width) {
      if (x === def.entry - 1) glyph = g.gapL;
      if (x === def.entry + 1) glyph = g.gapR;
      if (x === def.entry) glyph = ' ';
    }
    cells.push(<Wall key={`b${x}`} glyph={glyph} className={x === def.entry ? 'wall-entry' : ''} title={x === def.entry ? 'Entry' : undefined} />);
  }

  // ── What spans a whole Device or the port: fills under the cells, dig bars over them ──
  const devices = def.devices.map((_, id) => ({ id, view: view.device(id) }));

  return (
    <div className="mine">
      {devices.map(({ id, view: d }) => <DeviceFill key={id} view={d} depth={depth} id={id} width={width} height={height} />)}
      <div className="mine-grid" style={{ '--cols': width + 2 } as CSSProperties}>
        {cells}
      </div>
      {devices.map(({ id, view: d }) => <DeviceDigBar key={id} view={d} width={width} height={height} />)}
      <PortDigBar view={view.portBar} width={width} height={height} />
    </div>
  );
}

/** One port cell of the top Wall: draws what its view says, its tooltip held while hovered (useFrozenTitle). */
function PortCell({ view, depth }: { view: ReadonlySignal<CellView>; depth: number }) {
  const v = view.value;
  const tooltip = useFrozenTitle(v.title);
  return (
    <div className={v.classes.join(' ')} {...tooltip} data-depth={depth} data-exit="" onClick={() => tapExit(depth)}>
      {v.label === undefined ? <Glyph glyph={v.glyph} /> : <PortLabelText label={v.label} />}
      {v.tiny !== null && <small className="tiny">{v.tiny}</small>}
      {v.corner && <span className="corner">{v.corner}</span>}
      <Floaters v={v} />
    </div>
  );
}

type GridSize = { width: number; height: number };

/** A producing Device's one fill across its footprint, under its cells; nothing for any other. */
function DeviceFill({ view, depth, id, width, height }: { view: ReadonlySignal<DeviceView>; depth: number; id: number } & GridSize) {
  const d = view.value;
  if (d.fill === undefined) return null;
  return (
    <div
      className={d.draining ? 'device-fill device-fill-draining' : 'device-fill'}
      style={{ ...footprintStyle(d, width, height), '--fill': d.fill, '--drain-ms': `${CLOCK.drainMs}ms` } as CSSProperties}
      onAnimationEnd={d.draining ? () => endDrain(depth, id) : undefined}
    />
  );
}

/** A buried Device's one dig bar along its top row, over its cells, while a dwarf digs it. */
function DeviceDigBar({ view, width, height }: { view: ReadonlySignal<DeviceView> } & GridSize) {
  const d = view.value;
  return d.digBar === undefined ? null : <DigBar at={footprintStyle({ ...d, h: 1 }, width, height)} fraction={d.digBar} />;
}

/** The port's one dig bar across its Wall cells, while a dwarf digs it. */
function PortDigBar({ view, width, height }: { view: ReadonlySignal<BarView | null> } & GridSize) {
  const port = view.value;
  return port && <DigBar at={footprintStyle(port, width, height)} fraction={port.digBar} />;
}

/**
 * Where a footprint sits over the grid, as percentages of the whole grid: its Wall included, so
 * Mine column x is grid column x + 1 and Mine row y (-1 for the top Wall) is grid row y + 1.
 */
function footprintStyle({ x, y, w, h }: Footprint, width: number, height: number): CSSProperties {
  const cols = width + 2;
  const rows = height + 2;
  return {
    left: `${((x + 1) / cols) * 100}%`,
    top: `${((y + 1) / rows) * 100}%`,
    width: `${(w / cols) * 100}%`,
    height: `${(h / rows) * 100}%`,
  };
}

/**
 * One Mine cell: draws what its view says, or the dwarf standing on it. Only a cell with a dwarf
 * on it reads the animation frame. Its tooltip holds still while hovered (useFrozenTitle).
 */
function Cell({ view, depth, i, frames }: { view: ReadonlySignal<CellView>; depth: number; i: number; frames: GlyphDef[] }) {
  const v = view.value;
  const tooltip = useFrozenTitle(v.title);
  return (
    <div
      role="gridcell"
      data-depth={depth}
      data-cell={i}
      className={v.classes.join(' ')}
      {...tooltip}
      onClick={() => tapCell(depth, i)}
    >
      {v.dwarf ? (
        <DwarfToken d={v.dwarf} frames={frames} f={frame.value} />
      ) : v.item || v.bug ? (
        // A real button so Tab reaches it and Enter/Space press it; the click bubbles to the cell.
        <button type="button" className={v.item ? 'item' : 'bug'} aria-label={v.title}>
          <Glyph glyph={v.glyph} />
          {v.tiny !== null && <small className="tiny">{v.tiny}</small>}
        </button>
      ) : (
        <>
          <Glyph glyph={v.glyph} />
          {v.tiny !== null && <small className={v.tinyCron ? 'tiny tiny-cron' : 'tiny'}>{v.tiny}</small>}
        </>
      )}
      <CellDigBar v={v} />
      <Floaters v={v} />
    </div>
  );
}

/** The Floaters rising from a Mine cell or a port cell: the newest lowest, older ones above it. */
function Floaters({ v }: { v: CellView }) {
  const fs = v.floaters ?? [];
  return fs.map((f, k) => (
    <span key={f.id} className="floater" style={floaterStyle(fs.length - 1 - k)} aria-live="polite">
      {f.text}
    </span>
  ));
}

/** A rock's dig bar along the top edge of its cell, its width the fraction left. */
function CellDigBar({ v }: { v: CellView }) {
  return v.digBar === undefined ? null : <span className="dig-bar" style={{ width: `${v.digBar * 100}%` }} />;
}

/** The one dig bar of a buried Device or the port: along the top of the row `at` covers, as wide as it. */
function DigBar({ at, fraction }: { at: CSSProperties; fraction: number }) {
  return (
    <div className="footprint" style={at}>
      <span className="dig-bar" style={{ width: `${fraction * 100}%` }} />
    </div>
  );
}
