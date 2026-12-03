import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import { CLOCK } from '@dmd/shared';
import { cellView, deviceView, portBar, portView, type CellView, type Footprint, type ViewContext } from '../game/cellView.ts';
import { floaterStyle } from '../game/floater.ts';
import type { PortLabel } from '../game/labels.ts';
import { endDrain, tapCell, tapExit } from '../state/actions.ts';
import { frame } from '../state/clock.ts';
import { bytes, deviceLevels, drains, dwarves, dwarvesBought, floaters, type LevelState } from '../state/world.ts';
import { DwarfToken } from './DwarfToken.tsx';
import { Glyph } from './Glyph.tsx';

function Wall({ glyph, className = '', ...rest }: { glyph: string } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={`wall ${className}`} {...rest}>
      <Glyph glyph={glyph} />
    </div>
  );
}

/**
 * A dug-out port cell's label: one line, or two stacked. --chars (the longest line) shrinks the
 * text to fit across the cell; big cells (Port capacity, max Level) get a larger size.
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

/** One Mine: the grid of cells framed by its Wall, with the port above and the Entry below. */
export function MineGrid({ lvl }: { lvl: LevelState }) {
  const { def } = lvl;
  const { width, height, depth } = def;
  const g = def.theme.glyphs;
  const ctx: ViewContext = {
    dwarves: dwarves.value,
    deviceLevels: deviceLevels.value,
    dwarvesBought: dwarvesBought.value,
    bytes: bytes.value,
    drains: drains.value,
    floaters: floaters.value,
  };
  const inPort = (x: number) => x >= def.exit.x && x < def.exit.x + def.exit.width;

  const cells: ReactNode[] = [];

  // ── Top Wall, with the port's stretch ──
  for (let x = -1; x <= width; x++) {
    let glyph = x === -1 ? g.wall.tl : x === width ? g.wall.tr : g.wall.h;
    if (x === def.exit.x - 1) glyph = g.gapL;
    if (x === def.exit.x + def.exit.width) glyph = g.gapR;
    if (x >= 0 && x < width && inPort(x)) {
      const v = portView(lvl, x, ctx);
      cells.push(
        <div key={`t${x}`} className={v.classes.join(' ')} title={v.title || undefined} data-depth={depth} data-exit="" onClick={() => tapExit(depth)}>
          {v.label === undefined ? <Glyph glyph={v.glyph} /> : <PortLabelText label={v.label} />}
          {v.tiny !== null && <small className="tiny">{v.tiny}</small>}
          {v.corner && <span className="corner">{v.corner}</span>}
          <Floaters v={v} />
        </div>,
      );
    } else {
      cells.push(<Wall key={`t${x}`} glyph={glyph} />);
    }
  }

  // ── Rows ──
  for (let y = 0; y < height; y++) {
    cells.push(<Wall key={`l${y}`} glyph={g.wall.v} />);
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      cells.push(<Cell key={i} lvl={lvl} i={i} ctx={ctx} />);
    }
    cells.push(<Wall key={`r${y}`} glyph={g.wall.v} />);
  }

  // ── Bottom Wall, with the Entry ──
  for (let x = -1; x <= width; x++) {
    let glyph = x === -1 ? g.wall.bl : x === width ? g.wall.br : g.wall.h;
    if (x === def.entry - 1) glyph = g.gapL;
    if (x === def.entry + 1) glyph = g.gapR;
    if (x === def.entry) glyph = ' ';
    cells.push(<Wall key={`b${x}`} glyph={glyph} className={x === def.entry ? 'wall-entry' : ''} title={x === def.entry ? 'Entry' : undefined} />);
  }

  // ── What spans a whole Device or the port: fills under the cells, dig bars over them ──
  const fills: ReactNode[] = [];
  const bars: ReactNode[] = [];
  const at = (f: Footprint) => footprintStyle(f, width, height);
  def.devices.forEach((_, id) => {
    const d = deviceView(lvl, id, ctx);
    if (d.fill !== undefined) {
      fills.push(
        <div
          key={id}
          className={d.draining ? 'device-fill device-fill-draining' : 'device-fill'}
          style={{ ...at(d), '--fill': d.fill, '--drain-ms': `${CLOCK.drainMs}ms` } as CSSProperties}
          onAnimationEnd={d.draining ? () => endDrain(depth, id) : undefined}
        />,
      );
    }
    if (d.digBar !== undefined) bars.push(<DigBar key={id} at={at({ ...d, h: 1 })} fraction={d.digBar} />);
  });
  const port = portBar(lvl, ctx);
  if (port) bars.push(<DigBar key="port" at={at(port)} fraction={port.digBar} />);

  return (
    <div className="mine">
      {fills}
      <div className="mine-grid" style={{ '--cols': width + 2 } as CSSProperties}>
        {cells}
      </div>
      {bars}
    </div>
  );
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

/** One Mine cell: draws what cellView() says, or the dwarf standing on it. */
function Cell({ lvl, i, ctx }: { lvl: LevelState; i: number; ctx: ViewContext }) {
  const v = cellView(lvl, i, ctx);
  const depth = lvl.def.depth;
  return (
    <div
      role="gridcell"
      data-depth={depth}
      data-cell={i}
      className={v.classes.join(' ')}
      title={v.title || undefined}
      onClick={() => tapCell(depth, i)}
    >
      {v.dwarf ? (
        <DwarfToken d={v.dwarf} frames={lvl.def.theme.glyphs.dwarf} f={frame.value} />
      ) : v.item || v.bug ? (
        // A real button so Tab reaches it and Enter/Space press it; the click bubbles to the cell.
        <button type="button" className={v.item ? 'item' : 'bug'} aria-label={v.title}>
          <Glyph glyph={v.glyph} />
          {v.tiny !== null && <small className="tiny">{v.tiny}</small>}
        </button>
      ) : (
        <>
          <Glyph glyph={v.glyph} />
          {v.tiny !== null && <small className="tiny">{v.tiny}</small>}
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
