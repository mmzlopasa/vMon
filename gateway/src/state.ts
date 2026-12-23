import type { Overall, SourceHealth, State } from './model.js';
import type { Snapshot, Source } from './sources/source.js';

const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Reads every source and merges the results. A source that fails or hangs makes
 * the overall status `unknown`, because silence is not proof of health.
 */
export async function collectState(
  sources: readonly Source[],
  now: () => Date = () => new Date(),
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<State> {
  const results = await Promise.all(sources.map((source) => readSource(source, now, timeoutMs)));
  const snapshots = results.flatMap((result) => (result.snapshot ? [result.snapshot] : []));
  const health = results.map((result) => result.health);
  const machines = snapshots.flatMap((snapshot) => snapshot.machines);
  const sites = snapshots.flatMap((snapshot) => snapshot.sites);
  const alerts = snapshots.flatMap((snapshot) => snapshot.alerts);

  return {
    schemaVersion: 1,
    demo: sources.some((source) => source.demo),
    generatedAt: now().toISOString(),
    overall: overallStatus({ machines, sites, alerts }, health),
    sources: health,
    machines,
    sites,
    alerts,
  };
}

export function overallStatus(snapshot: Snapshot, health: readonly SourceHealth[]): Overall {
  const statuses = [...snapshot.machines, ...snapshot.sites].map((item) => item.status);
  const severities = snapshot.alerts.map((alert) => alert.severity);

  if (statuses.includes('critical') || severities.includes('critical')) return 'critical';
  if (
    health.length === 0 ||
    health.some((source) => source.status === 'unknown') ||
    statuses.includes('unknown')
  ) {
    return 'unknown';
  }
  if (statuses.includes('warning') || severities.includes('warning')) return 'warning';
  return 'ok';
}

async function readSource(
  source: Source,
  now: () => Date,
  timeoutMs: number,
): Promise<{ health: SourceHealth; snapshot: Snapshot | null }> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('timeout'));
    }, timeoutMs);
  });

  try {
    const snapshot = await Promise.race([source.read(controller.signal), timeout]);
    return { snapshot, health: health(source, now, 'ok', null) };
  } catch (error) {
    // Upstream errors can carry URLs or tokens, so only the kind is exposed.
    const timedOut = error instanceof Error && error.message === 'timeout';
    const message = timedOut ? 'Source did not answer in time' : 'Source could not be read';
    return { snapshot: null, health: health(source, now, 'unknown', message) };
  } finally {
    clearTimeout(timer);
  }
}

function health(
  source: Source,
  now: () => Date,
  status: SourceHealth['status'],
  message: string | null,
): SourceHealth {
  return { id: source.id, status, checkedAt: now().toISOString(), message };
}
