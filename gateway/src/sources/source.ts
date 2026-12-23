import type { Alert, Machine, Site } from '../model.js';

export interface Snapshot {
  machines: Machine[];
  sites: Site[];
  alerts: Alert[];
}

/** One upstream system. Everything specific to it stays inside its own module. */
export interface Source {
  readonly id: string;
  readonly demo: boolean;
  read(signal: AbortSignal): Promise<Snapshot>;
}
