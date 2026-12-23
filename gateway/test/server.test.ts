import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { State } from '../src/model.js';
import { buildServer } from '../src/server.js';
import { mockSource } from '../src/sources/mock.js';

describe('server', () => {
  it('serves health and a valid state', async () => {
    const app = buildServer({ sources: [mockSource()], version: 'test' });
    const health = await app.inject('/healthz');
    expect(health.json()).toEqual({ status: 'ok', version: 'test' });
    const state = await app.inject('/api/v1/state');
    expect(state.headers['cache-control']).toBe('no-store');
    expect(State.parse(state.json()).overall).toBe('warning');
    await app.close();
  });

  it('refuses real sources while there is no authentication', () => {
    expect(() =>
      buildServer({ sources: [{ ...mockSource(), demo: false }], version: 'test' }),
    ).toThrow(/authentication/);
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
  it('requires an explicit mode and hides values in errors', () => {
    expect(() => loadConfig({})).toThrow(/VMON_MODE/);
    expect(() => loadConfig({ VMON_MODE: 'mock', VMON_PORT: 'hunter2' })).toThrow(
      expect.not.objectContaining({ message: expect.stringContaining('hunter2') }) as Error,
    );
  });

  it('binds to loopback by default', () => {
    expect(loadConfig({ VMON_MODE: 'mock' })).toMatchObject({ host: '127.0.0.1', port: 8080 });
  });
});
