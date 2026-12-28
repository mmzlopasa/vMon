import { z } from 'zod';

/** `unknown` means "we could not check". It must never be shown as healthy. */
export const Status = z.enum(['ok', 'warning', 'critical', 'unknown', 'off']);
export type Status = z.infer<typeof Status>;

const Percent = z.number().min(0).max(100);
const Instant = z.iso.datetime();

export const SourceHealth = z.object({
  id: z.string().min(1),
  status: z.enum(['ok', 'unknown']),
  checkedAt: Instant,
  message: z.string().nullable(),
  /** When the numbers shown from this source were measured. Null when it is not known. */
  measuredAt: Instant.nullable(),
});
export type SourceHealth = z.infer<typeof SourceHealth>;

/** What the app may ask for. There is no forced stop and nothing for a host. */
export const Action = z.enum(['start', 'shutdown', 'reboot', 'backup']);
export type Action = z.infer<typeof Action>;

export const Machine = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum(['host', 'vm', 'container']),
  status: Status,
  cpuPercent: Percent.nullable(),
  memoryPercent: Percent.nullable(),
  diskPercent: Percent.nullable(),
  uptimeSeconds: z.number().int().nonnegative().nullable(),
  lastBackupAt: Instant.nullable(),
  /** What is possible now. Empty when actions are not set up or not allowed. */
  actions: z.array(Action),
});
export type Machine = z.infer<typeof Machine>;

export const Site = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  status: Status,
  responseMs: z.number().nonnegative().nullable(),
  certificateDaysLeft: z.number().int().nullable(),
  mutedUntil: Instant.nullable(),
});
export type Site = z.infer<typeof Site>;

export const Pool = z.object({
  name: z.string().min(1),
  state: z.string().min(1),
  devices: z.array(
    z.object({ name: z.string(), state: z.string(), errors: z.number().int().nonnegative() }),
  ),
});
export type Pool = z.infer<typeof Pool>;

export const Storage = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  status: Status,
  usedPercent: Percent.nullable(),
  totalBytes: z.number().int().nonnegative().nullable(),
  /** A plain sentence about what is wrong, when the source gives one. */
  detail: z.string().nullable(),
  pool: Pool.nullable(),
});
export type Storage = z.infer<typeof Storage>;

export const Alert = z.object({
  id: z.string().min(1),
  severity: z.enum(['info', 'warning', 'critical']),
  title: z.string().min(1),
  detail: z.string().nullable(),
  startedAt: Instant,
  acknowledged: z.boolean(),
  /** `connection` means the monitoring lost a server, not that something on it broke. */
  category: z.enum(['connection', 'resource']),
});
export type Alert = z.infer<typeof Alert>;

export const Hosting = z.object({
  services: z.array(z.object({ name: z.string().min(1), status: Status })),
  accounts: z.number().int().nonnegative(),
  suspended: z.number().int().nonnegative(),
});
export type Hosting = z.infer<typeof Hosting>;

export const State = z.object({
  schemaVersion: z.literal(1),
  /** True when the data is invented for development. The app must label it. */
  demo: z.boolean(),
  generatedAt: Instant,
  overall: z.enum(['ok', 'warning', 'critical', 'unknown']),
  sources: z.array(SourceHealth),
  machines: z.array(Machine),
  sites: z.array(Site),
  storages: z.array(Storage),
  alerts: z.array(Alert),
  hosting: Hosting.nullable(),
  /** The outage the phones were told about. */
  outage: z.object({ startedAt: Instant, acknowledged: z.boolean() }).nullable(),
  /** No notifications until then. */
  mutedUntil: Instant.nullable(),
  /** The parts that need their own setup on the gateway. */
  features: z.object({ charts: z.boolean(), monitors: z.boolean() }),
});
export type State = z.infer<typeof State>;
export type Overall = State['overall'];

/** One change of status. `from` is null for something new, `to` for something gone. */
export const HistoryEvent = z.object({
  id: z.number().int().positive(),
  at: Instant,
  kind: z.enum(['source', 'machine', 'site', 'storage', 'alert', 'action']),
  itemId: z.string().min(1),
  name: z.string().min(1),
  from: z.string().nullable(),
  to: z.string().nullable(),
});
export type HistoryEvent = z.infer<typeof HistoryEvent>;

export const HistoryPage = z.object({
  events: z.array(HistoryEvent),
  /** Pass as `before` to read older events. Null when there are none. */
  nextBefore: z.number().int().positive().nullable(),
});
