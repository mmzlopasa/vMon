import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { Charts } from '../src/charts.js';
import { MonitorInput } from '../src/kuma-admin.js';
import { whmSource } from '../src/sources/whm.js';
import { buildState, readSources } from '../src/state.js';
import { Updates } from '../src/update.js';

let server: Server | undefined;
afterEach(() => server?.close());
const serve = async (answer: (url: string, headers: NodeJS.Dict<string | string[]>) => unknown) => {
  server = createServer((request, response) => {
    const body = answer(request.url ?? '', request.headers);
    response.statusCode = body === undefined ? 403 : 200;
    response.end(JSON.stringify(body ?? null));
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

describe('charts', () => {
  it('thins long series and asks Pulse once', async () => {
    let asked = 0;
    const cpu = Array.from({ length: 1000 }, (_, i) => ({ timestamp: i, value: 30.04 }));
    const url = await serve((path, headers) => {
      if (path !== '/api/charts?range=24h' || headers['x-api-token'] !== 't') return undefined;
      asked += 1;
      return { data: { a: { cpu, memory: [] } }, nodeData: { n: { cpu: [] } } };
    });
    const charts = new Charts({ url, token: 't' });
    const chart = await charts.read({ family: 'data', id: 'a' }, '24h');
    expect(chart.cpu.length).toBeLessThanOrEqual(120);
    expect(chart.cpu.at(-1)).toEqual([999, 30]);
    expect(await charts.read({ family: 'nodeData', id: 'gone' }, '24h')).toEqual({
      cpu: [],
      memory: [],
      disk: [],
    });
    expect(asked).toBe(1);
  });
});

describe('hosting', () => {
  const service = (name: string, running: number, extra = {}) => ({
    name,
    display_name: name,
    enabled: 1,
    installed: 1,
    monitored: 1,
    running,
    ...extra,
  });
  const read = async (services: unknown) => {
    const url = await serve((path, headers) => {
      if (headers.authorization !== 'whm root:t') return undefined;
      if (path.startsWith('/json-api/servicestatus')) return { data: { service: services } };
      return {
        data: {
          acct: [
            { user: 'a', suspended: 0 },
            { user: 'b', suspended: 1 },
          ],
        },
      };
    });
    const now = () => new Date('2026-01-01T12:00:00.000Z');
    const source = whmSource({ url, user: 'root', token: 't' }, now);
    return buildState(await readSources([source], now), now());
  };

  it('counts accounts and names a stopped service', async () => {
    const state = await read([
      service('httpd', 1),
      service('exim', 0),
      service('unused', 0, { monitored: 0 }),
    ]);
    expect(state.hosting).toEqual({
      services: [
        { name: 'exim', status: 'critical' },
        { name: 'httpd', status: 'ok' },
      ],
      accounts: 2,
      suspended: 1,
    });
    expect(state.overall).toBe('critical');
    expect(state.alerts).toHaveLength(1);
  });

  it('is unknown when WHM answers something else', async () => {
    const state = await read([]);
    expect(state.overall).toBe('unknown');
    expect(state.hosting).toBeNull();
  });
});

describe('updates', () => {
  it('finds the newest app and asks rarely', async () => {
    let asked = 0;
    const url = 'https://example.com/vMon.apk';
    const updates = new Updates(() => {
      asked += 1;
      const assets = [{ name: 'vMon.apk', browser_download_url: url }];
      return Promise.resolve(Response.json({ tag_name: 'build-31', assets }));
    });
    expect(await updates.latest()).toEqual({ build: 31, url });
    await updates.latest();
    expect(asked).toBe(1);
  });
});

describe('monitor input', () => {
  const base = { name: 'Shop', type: 'http', target: 'https://example.com', intervalSeconds: 60 };
  it.each([
    [{}, true],
    [{ target: 'example.com' }, false],
    [{ target: 'file:///etc/passwd' }, false],
    [{ type: 'port', target: 'example.com' }, false],
    [{ type: 'port', target: 'example.com', port: 443 }, true],
    [{ type: 'ping', target: 'example.com; ls' }, false],
    [{ intervalSeconds: 1 }, false],
    [{ type: 'docker' }, false],
  ])('checks %j', (change, valid) => {
    expect(MonitorInput.safeParse({ ...base, ...change }).success).toBe(valid);
  });
});
