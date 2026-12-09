import { getDeviceModel } from './devices.ts';
import { CRON_CHIP, DUPLEX_CHIP, COMM_PORT_TECHS } from './commPort.ts';

/** Display name for any chip id: device models, Comm Port Technologies, or special chips. */
export function chipName(id: string): string {
  if (id === CRON_CHIP) return 'cron job';
  if (id === DUPLEX_CHIP) return 'Duplex chip';
  const tech = COMM_PORT_TECHS.find((t) => t.id === id);
  if (tech) return `${tech.name} chip`;
  return `${getDeviceModel(id).name} chip`;
}
