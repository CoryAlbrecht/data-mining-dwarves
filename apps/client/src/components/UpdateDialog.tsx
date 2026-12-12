import { retryUpdate, updateNotice } from '../state/update.ts';
import { levels } from '../state/world.ts';
import { themeClass, themeVars } from './theme.ts';

/**
 * The Update pop-up: the new build is being fetched and applied, after ♽ was tapped or the Mines
 * were remodelled. It can't be dismissed: the page reloads onto the new build. If the new build
 * didn't arrive in time, it says so and offers Reload. Wears the newest Mine's Theme.
 */
export function UpdateDialog() {
  const notice = updateNotice.value;
  if (!notice) return null;
  const theme = levels.value.at(-1)?.def.theme;
  return (
    <dialog
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      className={`game-dialog update-dialog${theme ? ` ${themeClass(theme)}` : ''}`}
      style={theme ? themeVars(theme) : undefined}
      aria-label="Update"
      onCancel={(e) => e.preventDefault()}
    >
      <div className="panel" role="status">
        <h3>Engineering change order</h3>
        <p className="muted">
          The circuit mines went through an engineering change order. Fetching the new lithography mask…
        </p>
        {notice === 'failed' && (
          <>
            <p>The lithography mask didn't arrive.</p>
            <div className="panel-actions">
              <button type="button" autoFocus onClick={retryUpdate}>
                Reload
              </button>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
