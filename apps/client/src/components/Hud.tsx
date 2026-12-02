import { bytes, dwarves, levels, totalRate } from '../state/world.ts';
import { formatBytes } from '../game/format.ts';
import { applyUpdate, updateReady } from '../state/update.ts';

const UPDATE_LABEL = 'Update ready: tap to reboot';

export function Hud() {
  return (
    <header className="hud">
      <div className="hud-stat">
        <span className="hud-label">Depth</span>
        <span className="hud-value">{levels.value.at(-1)?.def.depth ?? 1}</span>
      </div>
      <div className="hud-stat hud-main">
        <span className="hud-label">Bytes</span>
        <span className="hud-value">{formatBytes(bytes.value)}</span>
        <span className="hud-sub">devices: {formatBytes(totalRate.value)}/s</span>
      </div>
      <div className="hud-stat">
        <span className="hud-label">Dwarves</span>
        <span className="hud-value">{dwarves.value.length}</span>
      </div>
      {updateReady.value && (
        // An Update waits: it applies at the next resume, or now if tapped. Not dismissable.
        <button type="button" className="hud-update" aria-label={UPDATE_LABEL} title={UPDATE_LABEL} onClick={applyUpdate}>
          ♽
        </button>
      )}
    </header>
  );
}
