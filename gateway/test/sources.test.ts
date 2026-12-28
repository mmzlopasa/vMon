import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { report } from '../src/report.js';
import { kumaSource, parseKuma } from '../src/sources/kuma.js';
import { parsePulse, pulseSource } from '../src/sources/pulse.js';
import { buildState, readSources } from '../src/state.js';

// Field names follow the collected samples. All values are invented.
const fixture = (name: string) => readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const pulseText = await fixture('pulse-state.json');
const kumaText = await fixture('kuma-metrics.txt');
const now = new Date('2026-01-01T12:00:00.000Z');

const changed = (change: (state: Record<string, any>) => void): string => {
  const state = JSON.parse(pulseText) as Record<string, any>;
  change(state);
  return JSON.stringify(state);
};

describe('pulse', () => {
  const snapshot = parsePulse(pulseText, now);
  const machine = (name: string) => snapshot.machines.find((m) => m.name === name);

  it('reads hosts, machines and containers, and skips templates and disks', () => {
    expect(snapshot.machines.map((m) => [m.name, m.kind, m.status])).toEqual([
      ['demo-host', 'host', 'ok'],
      ['demo-web', 'vm', 'ok'],
      ['demo-archive', 'vm', 'off'],
      ['demo-dns', 'container', 'warning'],
      ['demo-quiet', 'vm', 'unknown'],
    ]);
  });

  it('keeps an idle CPU at 0 but drops leftovers of stopped and silent machines', () => {
    expect(machine('demo-host')).toMatchObject({ cpuPercent: 6.3, memoryPercent: 52 });
    expect(machine('demo-dns')?.cpuPercent).toBe(0);
    expect(machine('demo-archive')).toMatchObject({ cpuPercent: null, uptimeSeconds: null });
    expect(machine('demo-quiet')).toMatchObject({ cpuPercent: null, memoryPercent: null });
  });

  it('knows when the numbers were measured', () => {
    expect(snapshot.measuredAt).toEqual(new Date(1767268792000));
  });

  it('reads storage and alerts', () => {
    expect(snapshot.storages).toEqual([
      {
        id: 'st-1',
        name: 'demo-pool',
        status: 'warning',
        usedPercent: 48,
        totalBytes: 4_000_000_000_000,
        detail: 'Pool demo-pool is degraded',
        pool: null,
      },
    ]);
    expect(snapshot.alerts[0]).toMatchObject({
      severity: 'critical',
      acknowledged: true,
      detail: null,
      startedAt: '2025-12-31T22:00:00.500Z',
    });
    expect(snapshot.alerts[1]).toMatchObject({ title: 'Disk at 91%', detail: 'demo-dns' });
  });

  it('does not blame LVM for a ZFS pool', () => {
    const read = (type: string, storage = {}) =>
      parsePulse(
        changed((s) => {
          const entry = s.resources.find((r: { id: string }) => r.id === 'st-1');
          entry.storage = {
            ...entry.storage,
            type,
            active: true,
            enabled: true,
            zfsPool: {
              name: 'demo-pool',
              state: 'DEGRADED',
              devices: [{ name: 'disk-1', state: 'UNAVAIL', readErrors: 2, writeErrors: 1 }],
            },
            ...storage,
          };
        }),
        now,
      ).storages[0];
    expect(read('zfspool')).toMatchObject({
      status: 'warning',
      pool: { state: 'DEGRADED', devices: [{ name: 'disk-1', state: 'UNAVAIL', errors: 3 }] },
    });
    expect(read('lvmthin')).toMatchObject({ status: 'ok', pool: null, detail: null });
    expect(read('lvmthin', { active: false })).toMatchObject({ status: 'unknown' });
  });

  it('shows one alert for a disk that Pulse reports once per storage', () => {
    const merged = parsePulse(
      changed((s) => {
        const copy = (id: string, level: string, device: string, acknowledged: boolean) => ({
          ...s.activeAlerts[0],
          id,
          level,
          acknowledged,
          metadata: { pool_name: 'demo-pool', device_name: device },
        });
        s.activeAlerts = [
          copy('a', 'warning', 'disk-1', true),
          copy('b', 'critical', 'disk-1', false),
          copy('c', 'critical', 'disk-2', true),
          s.activeAlerts[1],
        ];
      }),
      now,
    );
    expect(merged.alerts.map((a) => [a.severity, a.acknowledged, a.detail])).toEqual([
      ['critical', false, 'Pool demo-pool'],
      ['critical', true, 'Pool demo-pool'],
      ['warning', false, 'demo-dns'],
    ]);
  });

  it('is unknown for machines on a server that Pulse cannot reach', () => {
    const lost = parsePulse(
      changed((s) => (s.connectionHealth['demo-node'] = false)),
      now,
    );
    expect(new Set(lost.machines.map((m) => m.status))).toEqual(new Set(['unknown']));
    expect(lost.problem).toMatch(/cannot reach/);
  });

  it('is unknown for a verdict it does not recognise or does not get', () => {
    const odd = parsePulse(
      changed((s) => {
        s.resources[0].health.verdict = 'splendid';
        delete s.resources[1].health;
      }),
      now,
    );
    expect(odd.machines.slice(0, 2).map((m) => m.status)).toEqual(['unknown', 'unknown']);
  });

  it.each([
    ['old data', changed((s) => (s.lastUpdate -= 600_000)), /stopped updating/],
    ['no servers', changed((s) => (s.connectionHealth = {})), /not watching/],
    ['no machines', changed((s) => (s.resources = [])), /no machines/],
    ['a missing field', changed((s) => delete s.activeAlerts), /format \(activeAlerts\)/],
    ['a login page', '<html>', /JSON/],
  ])('refuses %s', (_name, text, message) => {
    expect(() => parsePulse(text, now)).toThrow(message);
  });

  it('does not name machines in a format error', () => {
    const text = changed((s) => (s.connectionHealth['demo-node'] = 'yes'));
    expect(() => parsePulse(text, now)).toThrow(/format \(connectionHealth\)$/);
  });
});

describe('kuma', () => {
  it('reads monitors, awkward names included, and skips groups', () => {
    const { sites } = parseKuma(kumaText);
    expect(sites.map((s) => [s.name, s.status])).toEqual([
      ['Demo shop', 'ok'],
      ['Demo "mail", old', 'critical'],
      ['Demo retry', 'warning'],
      ['Demo maintenance', 'off'],
      ['Demo certificate', 'warning'],
      ['Demo future', 'unknown'],
    ]);
    expect(sites[0]).toMatchObject({ responseMs: 128, certificateDaysLeft: 61 });
    expect(sites[1]?.responseMs).toBeNull();
  });

  it('refuses a page without monitors', () => {
    expect(() => parseKuma('process_cpu_user_seconds_total 1\n')).toThrow(/no monitors/);
  });
});

describe('over the network', () => {
  let server: Server | undefined;
  afterEach(() => server?.close());

  const listen = async (handler: Parameters<typeof createServer>[1]): Promise<string> => {
    server = createServer(handler as never);
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  const read = async (url: string) =>
    buildState(
      await readSources(
        [pulseSource({ url, token: 'pulse-t' }, () => now), kumaSource({ url, key: 'kuma-k' })],
        () => now,
      ),
      now,
    );

  it('sends each token to its own source and reports counts without names', async () => {
    const url = await listen((request, response) => {
      const pulse = request.url === '/api/state' && request.headers['x-api-token'] === 'pulse-t';
      const basic = `Basic ${Buffer.from(':kuma-k').toString('base64')}`;
      const kuma = request.url === '/metrics' && request.headers.authorization === basic;
      response.statusCode = pulse || kuma ? 200 : 401;
      response.end(pulse ? pulseText : kuma ? kumaText : '');
    });
    const state = await read(url);
    expect(state.sources.map((s) => s.status)).toEqual(['ok', 'ok']);
    expect(state.overall).toBe('critical');
    const text = report(state);
    expect(text).toContain('vms: 3 (1 ok, 1 off, 1 unknown)');
    expect(text).not.toMatch(/demo/i);
  });

  it.each([
    [401, 'Access was refused (401)'],
    [500, 'Unexpected answer (500)'],
  ])('turns %i into unknown', async (code, message) => {
    const url = await listen((_request, response) => response.writeHead(code).end());
    const state = await read(url);
    expect(state.overall).toBe('unknown');
    expect(state.sources.map((s) => s.message)).toEqual([message, message]);
  });

  it('does not follow a redirect with the token', async () => {
    const seen: string[] = [];
    const url = await listen((request, response) => {
      seen.push(request.url ?? '');
      response.writeHead(302, { location: '/elsewhere' }).end();
    });
    expect((await read(url)).overall).toBe('unknown');
    expect(seen).not.toContain('/elsewhere');
  });

  it('is unknown when nothing listens', async () => {
    const state = await read('http://127.0.0.1:1');
    expect(state.sources[0]?.message).toBe('Could not connect');
  });
});
