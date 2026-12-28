import { z } from 'zod';
import type { Alert, Machine, Status, Storage } from '../model.js';
import { getText } from './http.js';
import { guestRef, nodeRef } from './proxmox.js';
import { emptySnapshot, SourceError, type ChartRef, type Snapshot, type Source } from './source.js';

// Field names come from the collected samples. The meaning of the values was
// checked in the Pulse 6.11.0 source: metrics are percentages from 0 to 100,
// and `health.verdict` is Pulse's own judgement of a resource.

const MAX_AGE_MS = 5 * 60_000;

const Metric = z.object({ current: z.number(), total: z.number().optional() }).nullish();
const Instance = z.object({ instance: z.string().nullish() });
const Proxmox = Instance.extend({
  nodeName: z.string().nullish(),
  vmid: z.number().nullish(),
  lastBackup: z.string().nullish(),
});

const Resource = z.object({
  id: z.string().min(1),
  type: z.string(),
  name: z.string().nullish(),
  displayName: z.string().nullish(),
  uptime: z.number().nullish(),
  lastSeen: z.number().nullish(),
  cpu: Metric,
  memory: Metric,
  disk: Metric,
  health: z.object({ verdict: z.string() }).nullish(),
  proxmox: Proxmox.nullish(),
  platformData: Instance.extend({ template: z.boolean().nullish() }).nullish(),
  storage: z
    .object({
      type: z.string().nullish(),
      active: z.boolean().nullish(),
      enabled: z.boolean().nullish(),
      riskSummary: z.string().nullish(),
      zfsPool: z
        .object({
          name: z.string().min(1),
          state: z.string().min(1),
          devices: z
            .array(
              z.object({
                name: z.string(),
                state: z.string(),
                readErrors: z.number().nullish(),
                writeErrors: z.number().nullish(),
                checksumErrors: z.number().nullish(),
              }),
            )
            .nullish(),
        })
        .nullish(),
    })
    .nullish(),
  metricsTarget: z.object({ resourceId: z.string().min(1) }).nullish(),
});
type Resource = z.infer<typeof Resource>;

const PulseAlert = z.object({
  id: z.string().min(1),
  level: z.string(),
  resourceName: z.string().nullish(),
  message: z.string().nullish(),
  startTime: z.string(),
  acknowledged: z.boolean(),
  type: z.string(),
  metadata: z
    .object({ pool_name: z.string().nullish(), device_name: z.string().nullish() })
    .nullish(),
});
type PulseAlert = z.infer<typeof PulseAlert>;

const PulseState = z.object({
  lastUpdate: z.number(),
  connectionHealth: z.record(z.string(), z.boolean()),
  resources: z.array(Resource),
  activeAlerts: z.array(PulseAlert),
});

const KINDS: Record<string, Machine['kind']> = {
  agent: 'host',
  vm: 'vm',
  'system-container': 'container',
};

// Anything not listed here, now or in a later Pulse, is unknown.
const VERDICTS: Record<string, Status> = {
  ok: 'ok',
  attention: 'warning',
  critical: 'critical',
  off: 'off',
};

export function pulseSource(
  options: { url: string; token: string },
  now: () => Date = () => new Date(),
): Source {
  return {
    id: 'pulse',
    demo: false,
    async read(signal) {
      const text = await getText(
        `${options.url}/api/state`,
        { 'x-api-token': options.token, accept: 'application/json' },
        signal,
      );
      return parsePulse(text, now());
    },
  };
}

export function parsePulse(text: string, now: Date): Snapshot {
  const state = decode(text);
  // Pulse keeps answering with old numbers when its own polling stops.
  if (now.getTime() - state.lastUpdate > MAX_AGE_MS) {
    throw new SourceError('Pulse has stopped updating');
  }
  const connections = Object.entries(state.connectionHealth);
  if (connections.length === 0) throw new SourceError('Pulse is not watching any server');
  const lost = new Set(connections.filter(([, healthy]) => !healthy).map(([name]) => name));

  const snapshot = emptySnapshot();
  const refs = new Map<string, string>();
  const charts = new Map<string, ChartRef>();
  for (const resource of state.resources) {
    if (resource.platformData?.template) continue;
    const kind = KINDS[resource.type];
    if (kind) {
      snapshot.machines.push(toMachine(resource, kind, lost));
      if (resource.metricsTarget) {
        const family = kind === 'host' ? 'nodeData' : 'data';
        charts.set(resource.id, { family, id: resource.metricsTarget.resourceId });
      }
      const node = resource.proxmox?.nodeName;
      const vmid = resource.proxmox?.vmid;
      if (node && kind === 'host') refs.set(resource.id, nodeRef(node));
      else if (node && vmid) refs.set(resource.id, guestRef(node, vmid));
    } else if (resource.type === 'storage') snapshot.storages.push(toStorage(resource, lost));
  }
  snapshot.refs = refs;
  snapshot.charts = charts;
  if (snapshot.machines.length === 0) throw new SourceError('Pulse listed no machines');
  snapshot.alerts = mergePoolAlerts(state.activeAlerts);
  // The oldest host reading, so the age shown in the app is never flattering.
  const seen = state.resources
    .filter((resource) => resource.type === 'agent')
    .flatMap((resource) => (resource.lastSeen ? [resource.lastSeen] : []));
  if (seen.length > 0) snapshot.measuredAt = new Date(Math.min(...seen));
  if (lost.size > 0) snapshot.problem = 'Pulse cannot reach every server';
  return snapshot;
}

function decode(text: string): z.infer<typeof PulseState> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new SourceError('Pulse did not answer with JSON');
  }
  const parsed = PulseState.safeParse(json);
  if (!parsed.success) {
    // Only the top level field: deeper keys can be names of real machines.
    const field = String(parsed.error.issues[0]?.path[0] ?? 'answer');
    throw new SourceError(`Pulse answered in an unexpected format (${field})`);
  }
  return parsed.data;
}

function status(resource: Resource, lost: ReadonlySet<string>): Status {
  const instance = resource.proxmox?.instance ?? resource.platformData?.instance;
  if (instance && lost.has(instance)) return 'unknown';
  return VERDICTS[resource.health?.verdict ?? ''] ?? 'unknown';
}

function toMachine(r: Resource, kind: Machine['kind'], lost: ReadonlySet<string>): Machine {
  const state = status(r, lost);
  // Numbers of a machine that is off or silent are leftovers, not readings.
  const live = state !== 'off' && state !== 'unknown';
  return {
    id: r.id,
    name: label(r),
    kind,
    status: state,
    cpuPercent: live ? percent(r.cpu?.current) : null,
    memoryPercent: live ? percent(r.memory?.current) : null,
    diskPercent: live ? percent(r.disk?.current) : null,
    uptimeSeconds: live && r.uptime && r.uptime > 0 ? Math.floor(r.uptime) : null,
    lastBackupAt: instant(r.proxmox?.lastBackup),
    actions: [],
  };
}

function toStorage(r: Resource, lost: ReadonlySet<string>): Storage {
  const total = r.disk?.total;
  const pool = r.storage?.zfsPool;
  // Pulse 6.11 blames the only ZFS pool of a server on every storage there. LVM
  // is never on ZFS, so there its judgement has to be made again.
  const wronglyBlamed = pool && r.storage?.type?.startsWith('lvm');
  if (wronglyBlamed) {
    const used = percent(r.disk?.current);
    const usable = r.storage?.active === true && r.storage.enabled === true && used !== null;
    const state = status(r, lost);
    return {
      id: r.id,
      name: label(r),
      status: state === 'unknown' || !usable ? 'unknown' : used >= 90 ? 'warning' : 'ok',
      usedPercent: used,
      totalBytes: total !== undefined && total > 0 ? Math.floor(total) : null,
      detail: null,
      pool: null,
    };
  }
  return {
    id: r.id,
    name: label(r),
    status: status(r, lost),
    usedPercent: percent(r.disk?.current),
    totalBytes: total !== undefined && total > 0 ? Math.floor(total) : null,
    detail: r.storage?.riskSummary || null,
    pool: pool
      ? {
          name: pool.name,
          state: pool.state,
          devices: (pool.devices ?? []).map((device) => ({
            name: device.name,
            state: device.state,
            errors:
              (device.readErrors ?? 0) + (device.writeErrors ?? 0) + (device.checksumErrors ?? 0),
          })),
        }
      : null,
  };
}

/**
 * Pulse 6.11 reports a pool problem once for every storage on the server, so one
 * missing disk arrives many times. The same pool and disk is one alert here.
 */
function mergePoolAlerts(alerts: readonly PulseAlert[]): Alert[] {
  const merged = new Map<string, Alert>();
  for (const source of alerts) {
    const pool = source.metadata?.pool_name;
    const key = pool
      ? `pool:${JSON.stringify([source.type, pool, source.metadata?.device_name ?? null])}`
      : source.id;
    const alert = { ...toAlert(source), id: key };
    const seen = merged.get(key);
    if (!seen) {
      merged.set(key, pool ? { ...alert, detail: `Pool ${pool}` } : alert);
      continue;
    }
    // The worst copy counts, and all of them must be acknowledged.
    if (alert.severity === 'critical') seen.severity = 'critical';
    if (alert.startedAt < seen.startedAt) seen.startedAt = alert.startedAt;
    seen.acknowledged &&= alert.acknowledged;
  }
  return [...merged.values()];
}

function toAlert(alert: PulseAlert): Alert {
  const startedAt = new Date(alert.startTime);
  if (Number.isNaN(startedAt.getTime())) {
    throw new SourceError('Pulse answered in an unexpected format (activeAlerts)');
  }
  const title = alert.message || alert.resourceName || 'Alert without a description';
  const name = alert.resourceName;
  return {
    id: alert.id,
    // An unfamiliar level still has to be seen.
    severity: alert.level === 'critical' || alert.level === 'info' ? alert.level : 'warning',
    title,
    detail: name && !title.includes(name) ? name : null,
    startedAt: startedAt.toISOString(),
    acknowledged: alert.acknowledged,
    category: alert.type.startsWith('connection') ? 'connection' : 'resource',
  };
}

/** Pulse writes the year 1 for "never". */
function instant(value: string | null | undefined): string | null {
  const date = new Date(value ?? '');
  return Number.isNaN(date.getTime()) || date.getUTCFullYear() < 2000 ? null : date.toISOString();
}

const label = (r: Resource): string => r.displayName || r.name || r.id;

function percent(value: number | undefined): number | null {
  if (value === undefined || !Number.isFinite(value) || value < 0) return null;
  return Math.min(100, Math.round(value * 10) / 10);
}
