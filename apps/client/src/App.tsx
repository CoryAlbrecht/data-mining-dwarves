import { GameDialog } from './components/Dialog.tsx';
import { DragGhost } from './components/DwarfToken.tsx';
import { Hud } from './components/Hud.tsx';
import { Inventory } from './components/Inventory.tsx';
import { LevelView } from './components/LevelView.tsx';
import { MiningElsewhere } from './components/MiningElsewhere.tsx';
import { Ticker } from './components/Ticker.tsx';
import { UpdateDialog } from './components/UpdateDialog.tsx';
import { WelcomeBack } from './components/WelcomeBack.tsx';
import { minedElsewhere } from './state/tabLock.ts';
import { levels, loading } from './state/world.ts';

export function App() {
  if (minedElsewhere.value) return <MiningElsewhere />;
  return (
    <div className="app">
      <div className="top">
        <div className="top-bar">
          <h1 className="title">Data Mining Dwarves</h1>
          <nav className="top-nav" aria-label="Site">
            <a href="/">Home</a>
            <a href="/instructions" target="_blank" rel="noopener">
              Instructions
            </a>
            <a href="/about" target="_blank" rel="noopener">
              About
            </a>
          </nav>
        </div>
        <Hud />
        <Ticker />
      </div>
      {/* The Chain grows upward: newest Mine on top, scroll down to visit older ones. */}
      <main className="chain">
        {[...levels.value].reverse().map((lvl) => (
          <LevelView key={lvl.def.depth} lvl={lvl} />
        ))}
        {levels.value.length === 0 && <p className="muted">{loading.value ? 'Spinning up the drill…' : 'No signal.'}</p>}
      </main>
      <Inventory />
      <DragGhost />
      <GameDialog />
      <WelcomeBack />
      <UpdateDialog />
    </div>
  );
}
