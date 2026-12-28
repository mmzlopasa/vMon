import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { State } from '../src/model.js';
import { proxmoxSource } from '../src/sources/proxmox.js';
import { parsePulse } from '../src/sources/pulse.js';
import type { Source } from '../src/sources/source.js';
import { buildState, readSources } from '../src/state.js';

const now = new Date('2026-01-01T12:00:00.000Z');
const pulseText = await readFile(new URL('./fixtures/pulse-state.json', import.meta.url), 'utf8');
const pulse: Source = {
  id: 'pulse',
  demo: false,
  read: () => Promise.resolve(parsePulse(pulseText, now)),
};

// Field names follow the collected samples. All values are invented.
const guest = (vmid: number, status: string, extra = {}) => ({
  vmid,
  status,
  name: 'x',
  cpu: 0.123,
  cpus: 4,
  mem: 900,
  maxmem: 1000,
  disk: 0,
  maxdisk: 1000,
  uptime: 500,
  ...extra,
});
const answers = (): Record<string, unknown> => ({
  '/api2/json/nodes': { data: [{ node: 'demo-node', status: 'online' }] },
  '/api2/json/nodes/demo-node/status': {
    data: {
      cpu: 0.0456,
      uptime: 777,
      memory: { total: 1000, available: 400, used: 700, free: 100 },
      rootfs: { total: 1000, used: 250 },
    },
  },
  '/api2/json/nodes/demo-node/qemu': {
    data: [guest(101, 'stopped', { cpu: 0, uptime: 0 }), guest(102, 'running')],
  },
  '/api2/json/nodes/demo-node/lxc': { data: [guest(201, 'running', { mem: 300, disk: 910 })] },
});

let server: Server | undefined;
afterEach(() => server?.close());
const read = async (data: Record<string, unknown>, token = 'a@pve!b=c'): Promise<State> => {
  server = createServer((request, response) => {
    const known = request.headers.authorization === 'PVEAPIToken=a@pve!b=c';
    const answer = data[request.url ?? ''];
    response.statusCode = !known ? 401 : answer === undefined ? 500 : 200;
    response.end(JSON.stringify(answer ?? null));
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const sources = [pulse, proxmoxSource({ url, token }, () => now)];
  return buildState(await readSources(sources, () => now), now);
};
const machine = (state: State, name: string) => state.machines.find((m) => m.name === name);

describe('proxmox', () => {
  it('replaces slow numbers with live ones', async () => {
    const state = await read(answers());
    expect(machine(state, 'demo-host')).toMatchObject({
      status: 'ok',
      cpuPercent: 4.6,
      memoryPercent: 60,
      diskPercent: 25,
      uptimeSeconds: 777,
    });
    expect(machine(state, 'demo-dns')).toMatchObject({
      status: 'warning',
      cpuPercent: 12.3,
      memoryPercent: 30,
      diskPercent: 91,
    });
    expect(state.sources.map((s) => s.measuredAt)).toEqual([null, now.toISOString()]);
  });

  it('notices a stop and a start before Pulse does', async () => {
    const state = await read(answers());
    expect(machine(state, 'demo-web')).toMatchObject({ status: 'off', cpuPercent: null });
    // Memory of a virtual machine stays with Pulse, which has none for one it saw off.
    expect(machine(state, 'demo-archive')).toMatchObject({
      status: 'ok',
      cpuPercent: 12.3,
      memoryPercent: null,
    });
  });

  it.each([
    ['a refused token', answers(), 'wrong', 'Access was refused (401)'],
    [
      'a missing list',
      { ...answers(), '/api2/json/nodes/demo-node/lxc': undefined },
      undefined,
      /500/,
    ],
    ['another format', { '/api2/json/nodes': { data: 'x' } }, undefined, /unexpected format/],
    ['no servers', { '/api2/json/nodes': { data: [] } }, undefined, /no servers/],
  ])('is unknown after %s, and Pulse keeps its numbers', async (_name, data, token, message) => {
    const state = await read(data, token);
    expect(state.sources[1]?.status).toBe('unknown');
    expect(state.sources[1]?.message).toMatch(message);
    expect(state.overall).toBe('unknown');
    expect(machine(state, 'demo-web')).toMatchObject({ status: 'ok', cpuPercent: 9 });
    expect(state.sources[0]?.measuredAt).not.toBeNull();
  });

  it('is unknown when one server of several is offline', async () => {
    const data = answers();
    data['/api2/json/nodes'] = {
      data: [
        { node: 'demo-node', status: 'online' },
        { node: 'other', status: 'offline' },
      ],
    };
    expect((await read(data)).sources[1]).toMatchObject({
      status: 'unknown',
      message: 'A Proxmox server is offline',
    });
  });
});
