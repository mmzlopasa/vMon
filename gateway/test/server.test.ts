import { readFile } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { History } from '../src/history.js';
import { State } from '../src/model.js';
import { Monitor } from '../src/monitor.js';
import { buildServer } from '../src/server.js';
import { createSources } from '../src/sources/index.js';
import { mockSource } from '../src/sources/mock.js';
import type { Source } from '../src/sources/source.js';

const history = new History(':memory:');
let app: FastifyInstance | undefined;
afterEach(() => app?.close());

const build = (sources: Source[]) => {
  const monitor = new Monitor({ sources, history, intervalMs: 15_000 });
  app = buildServer({ sources, monitor, history, version: 'test' });
  return { app, monitor };
};

describe('server', () => {
  it('serves health and a valid state', async () => {
    const { app, monitor } = build([mockSource()]);
    await monitor.check();
    expect((await app.inject('/healthz')).json()).toEqual({ status: 'ok', version: 'test' });
    const state = await app.inject('/api/v1/state');
    expect(state.headers['cache-control']).toBe('no-store');
    expect(State.parse(state.json()).overall).toBe('warning');
  });

  it('pages through the history', async () => {
    let status: 'ok' | 'critical' = 'ok';
    const mock = mockSource();
    const flapping: Source = {
      id: 'flapping',
      demo: true,
      read: async (signal) => {
        const snapshot = await mock.read(signal);
        return { ...snapshot, sites: snapshot.sites.map((s) => ({ ...s, status })) };
      },
    };
    const { app, monitor } = build([flapping]);
    await monitor.check();
    status = 'critical';
    await monitor.check();
    const first = (await app.inject('/api/v1/events?limit=1')).json();
    expect(first.events).toHaveLength(1);
    const next = await app.inject(`/api/v1/events?limit=1&before=${first.nextBefore}`);
    expect(next.json()).toMatchObject({ events: [{ to: 'critical' }], nextBefore: null });
    expect((await app.inject('/api/v1/events?limit=9999')).statusCode).toBe(400);
  });

  it('streams the state at once and after every check', async () => {
    const { app, monitor } = build([mockSource()]);
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const received: string[] = [];
    const socket = new WebSocket(`${address.replace('http', 'ws')}/api/v1/stream`);
    socket.addEventListener('message', (message) => {
      received.push(State.parse(JSON.parse(String(message.data))).overall);
    });
    await expect.poll(() => received).toEqual(['unknown']);
    await monitor.check();
    await expect.poll(() => received).toEqual(['unknown', 'warning']);
    socket.close();
  });

  it('refuses real sources while there is no authentication', () => {
    const live = {
      pulse: { url: 'http://pulse.example', token: 'x' },
      kuma: { url: 'http://kuma.example', key: 'x' },
    };
    expect(() => build(createSources(live))).toThrow(/authentication/);
  });
});

describe('contract', () => {
  it('has an example that matches the schema', async () => {
    const file = new URL('../../contract/examples/state.json', import.meta.url);
    expect(() => State.parse(JSON.parse('{}'))).toThrow();
    State.parse(JSON.parse(await readFile(file, 'utf8')));
  });
});

describe('config', () => {
  const live = {
    VMON_MODE: 'live',
    VMON_PULSE_URL: 'http://pulse.example:7655/',
    VMON_PULSE_TOKEN: 'hunter2',
    VMON_KUMA_URL: 'http://kuma.example:3001',
    VMON_KUMA_KEY: 'hunter3',
  };

  it('requires an explicit mode and hides values in errors', () => {
    expect(() => loadConfig({})).toThrow(/VMON_MODE/);
    for (const env of [
      { VMON_MODE: 'mock', VMON_PORT: 'hunter2' },
      { ...live, VMON_KUMA_URL: 'ftp://user:hunter2@host' },
      { ...live, VMON_KUMA_KEY: '' },
    ]) {
      let message = '';
      try {
        loadConfig(env);
      } catch (error) {
        message = String(error);
      }
      expect(message).toMatch(/Invalid configuration/);
      expect(message).not.toMatch(/hunter/);
    }
  });

  it('binds to loopback by default', () => {
    expect(loadConfig({ VMON_MODE: 'mock' })).toMatchObject({
      host: '127.0.0.1',
      port: 8080,
      live: null,
    });
  });

  it('reads the real sources', () => {
    expect(loadConfig(live).live?.pulse).toEqual({
      url: 'http://pulse.example:7655',
      token: 'hunter2',
    });
  });
});
