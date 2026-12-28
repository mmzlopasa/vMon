import type { Alert, Hosting, Machine, Site, Storage } from '../model.js';

/** What a server says about a machine right now. */
export interface LiveReading {
  running: boolean;
  cpuPercent: number | null;
  /** Null when another source knows better. */
  memoryPercent: number | null;
  diskPercent: number | null;
  uptimeSeconds: number | null;
}

export interface ChartRef {
  family: 'data' | 'nodeData';
  id: string;
}

export interface Snapshot {
  machines: Machine[];
  sites: Site[];
  storages: Storage[];
  alerts: Alert[];
  hosting?: Hosting;
  /** Set when the source answered but could not see everything it watches. */
  problem?: string;
  /** When the source itself measured this. */
  measuredAt?: Date;
  /** Machine id to the reference that `live` of another source uses for it. */
  refs?: ReadonlyMap<string, string>;
  /** Machine id to its series in the charts of Pulse. */
  charts?: ReadonlyMap<string, ChartRef>;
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
  /** For a source that should not be asked every few seconds. */
  readonly minIntervalMs?: number;
  read(signal: AbortSignal): Promise<Snapshot>;
}

/** An error whose message is written by us, so it is safe to show in the app. */
export class SourceError extends Error {}
