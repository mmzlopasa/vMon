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

export const Machine = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum(['host', 'vm', 'container']),
  status: Status,
  cpuPercent: Percent.nullable(),
  memoryPercent: Percent.nullable(),
  diskPercent: Percent.nullable(),
  uptimeSeconds: z.number().int().nonnegative().nullable(),
});
export type Machine = z.infer<typeof Machine>;

export const Site = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  status: Status,
  responseMs: z.number().nonnegative().nullable(),
  certificateDaysLeft: z.number().int().nullable(),
});
export type Site = z.infer<typeof Site>;

export const Storage = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  status: Status,
  usedPercent: Percent.nullable(),
  totalBytes: z.number().int().nonnegative().nullable(),
  /** A plain sentence about what is wrong, when the source gives one. */
  detail: z.string().nullable(),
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
});
export type State = z.infer<typeof State>;
export type Overall = State['overall'];

/** One change of status. `from` is null for something new, `to` for something gone. */
export const HistoryEvent = z.object({
  id: z.number().int().positive(),
  at: Instant,
  kind: z.enum(['source', 'machine', 'site', 'storage', 'alert']),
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
