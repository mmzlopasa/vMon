import type { Snapshot, Source } from './source.js';

/** Invented data for development. Names are deliberately generic. */
export function mockSource(now: () => Date = () => new Date()): Source {
  return {
    id: 'mock',
    demo: true,
    read(): Promise<Snapshot> {
      const startedAt = new Date(now().getTime() - 42 * 60_000).toISOString();
      return Promise.resolve({
        measuredAt: now(),
        machines: [
          machine('host-1', 'demo-host', 'host', 'ok', 6, 52, 57, 142_000),
          machine('vm-101', 'demo-web', 'vm', 'ok', 9, 41, 60, 142_000),
          machine('vm-102', 'demo-database', 'vm', 'warning', 14, 63, 91, 86_400),
          machine('ct-201', 'demo-dns', 'container', 'ok', 1, 29, 44, 142_000),
          machine('vm-103', 'demo-archive', 'vm', 'off', null, null, null, null),
        ],
        sites: [
          {
            id: 's1',
            name: 'Demo shop',
            status: 'ok',
            responseMs: 128,
            certificateDaysLeft: 61,
            mutedUntil: null,
          },
          {
            id: 's2',
            name: 'Demo mail',
            status: 'ok',
            responseMs: 74,
            certificateDaysLeft: 23,
            mutedUntil: null,
          },
        ],
        storages: [
          {
            id: 'st-1',
            name: 'demo-pool',
            status: 'ok',
            usedPercent: 48,
            totalBytes: 4_000_000_000_000,
            detail: null,
            pool: {
              name: 'demo-pool',
              state: 'ONLINE',
              devices: [
                { name: 'disk-1', state: 'ONLINE', errors: 0 },
                { name: 'disk-2', state: 'ONLINE', errors: 0 },
              ],
            },
          },
        ],
        alerts: [
          {
            id: 'a1',
            severity: 'warning',
            title: 'demo-database is running out of disk space',
            detail: '91% used, threshold 90%',
            startedAt,
            acknowledged: false,
            category: 'resource',
          },
        ],
      });
    },
  };
}

function machine(
  id: string,
  name: string,
  kind: Snapshot['machines'][number]['kind'],
  status: Snapshot['machines'][number]['status'],
  cpuPercent: number | null,
  memoryPercent: number | null,
  diskPercent: number | null,
  uptimeSeconds: number | null,
): Snapshot['machines'][number] {
  return {
    id,
    name,
    kind,
    status,
    cpuPercent,
    memoryPercent,
    diskPercent,
    uptimeSeconds,
    lastBackupAt: null,
    actions: [],
  };
}
