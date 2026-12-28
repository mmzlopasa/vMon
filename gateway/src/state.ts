import type { Hosting, Machine, Overall, SourceHealth, State } from './model.js';
import { SourceError, type LiveReading, type Snapshot, type Source } from './sources/source.js';

export const SOURCE_TIMEOUT_MS = 10_000;

export interface Reading {
  source: Source;
  health: SourceHealth;
  /** Null when the source did not answer. */
  snapshot: Snapshot | null;
}

export function readSources(
  sources: readonly Source[],
  now: () => Date = () => new Date(),
  timeoutMs = SOURCE_TIMEOUT_MS,
): Promise<Reading[]> {
  return Promise.all(sources.map((source) => readSource(source, now, timeoutMs)));
}

/**
 * Merges the readings. A source that fails or hangs makes the overall status
 * `unknown`, because silence is not proof of health. What it reported earlier
 * stays on the list, marked `unknown`, so nothing quietly disappears.
 */
export function buildState(
  readings: readonly Reading[],
  now: Date,
  lastKnown: ReadonlyMap<string, Snapshot> = new Map(),
): State {
  const live = new Map(readings.flatMap(({ snapshot }) => [...(snapshot?.live ?? [])]));
  const snapshots = readings.flatMap(({ source, snapshot }) => {
    if (snapshot) return [withLive(snapshot, live)];
    const previous = lastKnown.get(source.id);
    return previous ? [withoutReadings(previous)] : [];
  });
  const state: State = {
    schemaVersion: 1,
    demo: readings.some(({ source }) => source.demo),
    generatedAt: now.toISOString(),
    overall: 'unknown',
    sources: readings.map(({ health, snapshot }) =>
      // The numbers on the screen are then the live ones, with their own time.
      live.size > 0 && snapshot && !snapshot.live ? { ...health, measuredAt: null } : health,
    ),
    machines: snapshots.flatMap((snapshot) => snapshot.machines),
    sites: snapshots.flatMap((snapshot) => snapshot.sites),
    storages: snapshots.flatMap((snapshot) => snapshot.storages),
    alerts: snapshots.flatMap((snapshot) => snapshot.alerts),
    hosting: snapshots.find((snapshot) => snapshot.hosting)?.hosting ?? null,
    outage: null,
    mutedUntil: null,
    features: { charts: false, monitors: false },
  };
  return { ...state, overall: overallStatus(state) };
}

function withLive(snapshot: Snapshot, live: ReadonlyMap<string, LiveReading>): Snapshot {
  if (live.size === 0 || !snapshot.refs) return snapshot;
  const machines = snapshot.machines.map((machine) => {
    const reading = live.get(snapshot.refs?.get(machine.id) ?? '');
    return reading ? withReading(machine, reading) : machine;
  });
  return { ...snapshot, machines };
}

function withReading(machine: Machine, reading: LiveReading): Machine {
  if (!reading.running) {
    return {
      ...machine,
      status: machine.status === 'critical' ? 'critical' : 'off',
      cpuPercent: null,
      memoryPercent: null,
      diskPercent: null,
      uptimeSeconds: null,
    };
  }
  return {
    ...machine,
    // Pulse needs a moment to notice a start. Its other judgements stand.
    status: machine.status === 'off' ? 'ok' : machine.status,
    cpuPercent: reading.cpuPercent ?? machine.cpuPercent,
    memoryPercent: reading.memoryPercent ?? machine.memoryPercent,
    diskPercent: reading.diskPercent ?? machine.diskPercent,
    uptimeSeconds: reading.uptimeSeconds ?? machine.uptimeSeconds,
  };
}

/** The same state once it is too old to trust. */
export function expired(state: State): State {
  const old = {
    ...state,
    ...withoutReadings(state),
    sources: state.sources.map((source) => ({
      ...source,
      status: 'unknown' as const,
      message: source.message ?? 'Checks have stopped',
    })),
  };
  return { ...old, overall: overallStatus(old) };
}

/** Alerts stay: a problem seen before the silence is still worth showing. */
function withoutReadings(
  snapshot: Pick<Snapshot, 'machines' | 'sites' | 'storages' | 'alerts'> & {
    hosting?: Hosting | null;
  },
): Pick<Snapshot, 'machines' | 'sites' | 'storages' | 'alerts' | 'hosting'> {
  const { hosting } = snapshot;
  return {
    machines: snapshot.machines.map((machine) => ({
      ...machine,
      status: 'unknown',
      cpuPercent: null,
      memoryPercent: null,
      diskPercent: null,
      uptimeSeconds: null,
      actions: [],
    })),
    sites: snapshot.sites.map((site) => ({ ...site, status: 'unknown', responseMs: null })),
    storages: snapshot.storages.map((storage) => ({ ...storage, status: 'unknown' })),
    alerts: snapshot.alerts,
    ...(hosting
      ? {
          hosting: {
            ...hosting,
            services: hosting.services.map(({ name }) => ({ name, status: 'unknown' as const })),
          },
        }
      : {}),
  };
}

export function overallStatus(
  state: Pick<State, 'sources' | 'machines' | 'sites' | 'storages' | 'alerts'>,
): Overall {
  const statuses = [...state.machines, ...state.sites, ...state.storages].map((i) => i.status);
  // An acknowledged alert is known about: it stays visible as a warning, but it
  // must not hide a new critical problem behind an old one.
  const severities = state.alerts.map((alert) =>
    alert.acknowledged && alert.severity === 'critical' ? 'warning' : alert.severity,
  );

  if (statuses.includes('critical') || severities.includes('critical')) return 'critical';
  if (
    state.sources.length === 0 ||
    state.sources.some((source) => source.status === 'unknown') ||
    statuses.includes('unknown')
  ) {
    return 'unknown';
  }
  if (statuses.includes('warning') || severities.includes('warning')) return 'warning';
  return 'ok';
}

export async function readSource(
  source: Source,
  now: () => Date,
  timeoutMs: number,
): Promise<Reading> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new SourceError('Source did not answer in time'));
      controller.abort();
    }, timeoutMs);
  });
  const health = (message: string | null, measuredAt?: Date): SourceHealth => ({
    id: source.id,
    status: message === null ? 'ok' : 'unknown',
    checkedAt: now().toISOString(),
    message,
    measuredAt: measuredAt?.toISOString() ?? null,
  });

  try {
    const snapshot = await Promise.race([source.read(controller.signal), timeout]);
    return { source, snapshot, health: health(snapshot.problem ?? null, snapshot.measuredAt) };
  } catch (error) {
    // Other errors can carry URLs or tokens, so only our own text is exposed.
    const message = error instanceof SourceError ? error.message : 'Source could not be read';
    return { source, snapshot: null, health: health(message) };
  } finally {
    clearTimeout(timer);
  }
}
