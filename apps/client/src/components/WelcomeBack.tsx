import { awayHeading, awayLines } from '../game/awayLines.ts';
import { dismissWelcomeBack } from '../state/actions.ts';
import { levels, welcomeBack } from '../state/world.ts';
import { themeClass, themeVars } from './theme.ts';

/**
 * "You data-mined …": what happened while the player was away. Modal over everything until
 * dismissed, so it also hides the redraw while catch-up applies. Wears the newest Mine's Theme.
 */
export function WelcomeBack() {
  const summary = welcomeBack.value;
  if (!summary) return null;
  const theme = levels.value.at(-1)?.def.theme;
  return (
    <dialog
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      className={`game-dialog welcome-back${theme ? ` ${themeClass(theme)}` : ''}`}
      style={theme ? themeVars(theme) : undefined}
      aria-label="While you were away"
      onCancel={(e) => {
        e.preventDefault();
        dismissWelcomeBack();
      }}
    >
      <div className="panel">
        <h3>{awayHeading(summary)}</h3>
        <ul>
          {awayLines(summary).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <div className="panel-actions">
          <button type="button" autoFocus onClick={dismissWelcomeBack}>
            Back to the mines
          </button>
        </div>
      </div>
    </dialog>
  );
}
