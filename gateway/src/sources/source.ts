import type { Alert, Machine, Site, Storage } from '../model.js';

export interface Snapshot {
  machines: Machine[];
  sites: Site[];
  storages: Storage[];
  alerts: Alert[];
  /** Set when the source answered but could not see everything it watches. */
  problem?: string;
  /** When the source itself measured this. */
  measuredAt?: Date;
}

export const emptySnapshot = (): Snapshot => ({
  machines: [],
  sites: [],
  storages: [],
  alerts: [],
});

/** One upstream system. Everything specific to it stays inside its own module. */
export interface Source {
  readonly id: string;
  readonly demo: boolean;
  read(signal: AbortSignal): Promise<Snapshot>;
}

/** An error whose message is written by us, so it is safe to show in the app. */
export class SourceError extends Error {}
