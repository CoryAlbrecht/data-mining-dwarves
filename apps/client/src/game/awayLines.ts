import { CLOCK } from '@dmd/shared';
import { formatBytes, formatDuration } from './format.ts';
import type { AwaySummary } from '../state/world.ts';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The welcome-back summary's heading: "You data-mined for 3h 12m". */
export function awayHeading(s: AwaySummary): string {
  return `You data-mined for ${formatDuration(s.seconds)}`;
}

/**
 * The welcome-back summary's lines, one per thing that happened; a line that would say zero is
 * left out. Away longer than the cap adds a friendly closing line (nothing was lost: the time past
 * the cap simply isn't credited).
 */
export function awayLines(s: AwaySummary): string[] {
  const lines: string[] = [];
  if (s.cronBytes > 0) lines.push(`Cron jobs collected ${formatBytes(s.cronBytes)}.`);
  if (s.uncoverBytes > 0) lines.push(`Uncovering hardware paid ${formatBytes(s.uncoverBytes)}.`);
  if (s.bufferedBytes > 0) lines.push(`${formatBytes(s.bufferedBytes)} waiting in Buffers.`);
  if (s.rocksBroken > 0) lines.push(`${plural(s.rocksBroken, 'bit-rock', 'bit-rocks')} broken.`);
  if (s.itemsOnFloor > 0) lines.push(`${plural(s.itemsOnFloor, 'Item', 'Items')} waiting on the floor.`);
  if (s.devicesUncovered > 0) lines.push(`${plural(s.devicesUncovered, 'Device', 'Devices')} uncovered.`);
  if (s.portsOpened > 0) lines.push(`${plural(s.portsOpened, 'port', 'ports')} opened.`);
  if (lines.length === 0) lines.push('All quiet in the mines. No packets lost, none found.');
  if (s.capped) {
    lines.push(`Your dwarves clocked out after ${formatDuration(CLOCK.maxOfflineSeconds)}. Even data miners need sleep.`);
  }
  return lines;
}
