import { dwarves, type LevelState } from '../state/world.ts';
import { MineGrid } from './MineGrid.tsx';
import { themeClass, themeVars } from './theme.ts';

/** One Mine of the Chain. Its look comes from the Theme (a skin only). */
export function LevelView({ lvl }: { lvl: LevelState }) {
  const { theme, depth, lan } = lvl.def;
  const style = themeVars(theme);
  const crew = dwarves.value.filter((d) => d.depth === depth);
  return (
    <section className={`level ${themeClass(theme)}`} style={style} aria-label={`Mine ${depth}`}>
      <header className="level-header">
        <span>
          LAN {lan + 1} · Mine {depth}
        </span>
        <span className="muted">{theme.name}</span>
      </header>
      <MineGrid lvl={lvl} />
      <p className="level-footer muted">
        {crew.length === 0 ? 'No dwarves here.' : `Dwarves: ${crew.map((d) => `L${d.level}`).join(' ')}`}
      </p>
    </section>
  );
}
