import { takeOver, tabPhase } from '../state/tabLock.ts';

/** In place of the game while another tab runs it: only one tab holds the pickaxe. */
export function MiningElsewhere() {
  const stopped = tabPhase.value === 'stopped';
  return (
    <div className="app mining-elsewhere">
      <div className="panel" role="alert">
        <h3>Already mining in another tab</h3>
        <p className="muted">
          {stopped
            ? 'Your dwarves followed you to another tab. Your progress is saved there.'
            : 'Only one tab can hold the pickaxe. This one takes over if that tab closes.'}
        </p>
        <div className="panel-actions">
          <button type="button" autoFocus onClick={takeOver}>
            Take over here
          </button>
        </div>
      </div>
    </div>
  );
}
