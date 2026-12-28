import type { Alert, Machine, Site, Storage } from '../model.js';

/** What a server says about a machine right now. */
export interface LiveReading {
  running: boolean;
  cpuPercent: number | null;
  /** Null when another source knows better. */
  memoryPercent: number | null;
  diskPercent: number | null;
  uptimeSeconds: number | null;
}

export interface Snapshot {
  machines: Machine[];
  sites: Site[];
  storages: Storage[];
  alerts: Alert[];
  /** Set when the source answered but could not see everything it watches. */
  problem?: string;
  /** When the source itself measured this. */
  measuredAt?: Date;
  /** Machine id to the reference that `live` of another source uses for it. */
  refs?: ReadonlyMap<string, string>;
  /** Fresh readings by reference. They replace the slower numbers of other sources. */
  live?: ReadonlyMap<string, LiveReading>;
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
