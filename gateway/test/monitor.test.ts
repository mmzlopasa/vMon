import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { History } from '../src/history.js';
import type { Status } from '../src/model.js';
import { Monitor } from '../src/monitor.js';
import { mockSource } from '../src/sources/mock.js';
import type { Snapshot, Source } from '../src/sources/source.js';

let time: number;
const now = () => new Date(time);
let folder: string;
let history: History;
let answer: () => Promise<Snapshot>;

const source: Source = { id: 'fake', demo: true, read: () => answer() };
const base = await mockSource(() => new Date('2026-01-01T12:00:00.000Z')).read(
  new AbortController().signal,
);
const withWeb = (status: Status): Snapshot => ({
  ...base,
  machines: base.machines.map((m) => (m.name === 'demo-web' ? { ...m, status } : m)),
});
const monitorFor = (h: History, onError?: (error: unknown) => void) =>
  new Monitor({
    sources: [source],
    history: h,
    intervalMs: 15_000,
    now,
    ...(onError ? { onError } : {}),
  });
const events = (h = history) => h.events(50).map((e) => [e.kind, e.name, e.from, e.to]);

beforeEach(() => {
  time = Date.parse('2026-01-01T12:00:00.000Z');
  folder = mkdtempSync(join(tmpdir(), 'vmon-'));
  history = new History(join(folder, 'vmon.db'));
  answer = () => Promise.resolve(base);
});
afterEach(() => {
  history.close();
  rmSync(folder, { recursive: true });
});

describe('monitor', () => {
  it('knows nothing before the first check', () => {
    expect(monitorFor(history).current()).toMatchObject({ overall: 'unknown', demo: true });
  });

  it('keeps the list but marks it unknown when the source stops', async () => {
    const monitor = monitorFor(history);
    await monitor.check();
    expect(monitor.current().overall).toBe('warning');
    answer = () => Promise.reject(new Error('gone'));
    await monitor.check();
    await monitor.check();
    const state = monitor.current();
    expect(state.overall).toBe('unknown');
    expect(state.machines).toHaveLength(base.machines.length);
    for (const item of [...state.machines, ...state.sites, ...state.storages]) {
      expect(item.status).toBe('unknown');
    }
    expect(state.machines[0]?.cpuPercent).toBeNull();
  });

  it('does not serve an old state as current when checks stop', async () => {
    const monitor = monitorFor(history);
    await monitor.check();
    time += 60_000;
    const state = monitor.current();
    expect(state.overall).toBe('unknown');
    expect(state.sources[0]).toMatchObject({ status: 'unknown', message: 'Checks have stopped' });
  });

  it('keeps monitoring when the history cannot be written', async () => {
    const closed = new History(join(folder, 'closed.db'));
    closed.close();
    const errors: unknown[] = [];
    const monitor = monitorFor(closed, (error) => errors.push(error));
    await monitor.check();
    expect(monitor.current().overall).toBe('warning');
    expect(errors).toHaveLength(1);
  });
});

describe('live reading', () => {
  const slow = 60_000;
  const start = async (sources: Source[]) => {
    const monitor = new Monitor({ sources, history, intervalMs: slow, liveIntervalMs: 20 });
    await monitor.start();
    return monitor;
  };

  it('reads fast only while someone is watching', async () => {
    let reads = 0;
    const counted: Source = { ...source, read: () => (reads++, answer()) };
    const monitor = await start([counted]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(reads).toBe(1);

    const leave = monitor.subscribe(() => undefined);
    await expect.poll(() => reads).toBeGreaterThan(4);
    leave();
    await new Promise((resolve) => setTimeout(resolve, 60));
    const after = reads;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(reads).toBe(after);
    monitor.stop();
  });

  it('is not held back by a source that hangs', async () => {
    let hang = false;
    let states = 0;
    const stuck: Source = {
      id: 'stuck',
      demo: true,
      read: () => (hang ? new Promise(() => undefined) : answer()),
    };
    const monitor = await start([source, stuck]);
    hang = true;
    monitor.subscribe(() => states++);
    await expect.poll(() => states).toBeGreaterThan(4);
    monitor.stop();
  });
});

describe('history', () => {
  it('starts empty, then stores only changes', async () => {
    const monitor = monitorFor(history);
    await monitor.check();
    await monitor.check();
    expect(events()).toEqual([]);
    answer = () => Promise.resolve(withWeb('critical'));
    await monitor.check();
    await monitor.check();
    expect(events()).toEqual([['machine', 'demo-web', 'ok', 'critical']]);
  });

  it('stores one event for a silent source, not one for each item', async () => {
    const monitor = monitorFor(history);
    await monitor.check();
    answer = () => Promise.reject(new Error('gone'));
    await monitor.check();
    answer = () => Promise.resolve({ ...withWeb('unknown'), problem: 'Cannot see everything' });
    await monitor.check();
    answer = () => Promise.resolve(withWeb('critical'));
    await monitor.check();
    expect(events()).toEqual([
      ['machine', 'demo-web', 'ok', 'critical'],
      ['source', 'fake', 'unknown', 'ok'],
      ['source', 'fake', 'ok', 'unknown'],
    ]);
  });

  it('notices what changed while the gateway was off', async () => {
    await monitorFor(history).check();
    history.close();
    history = new History(join(folder, 'vmon.db'));
    answer = () => Promise.resolve(withWeb('off'));
    await monitorFor(history).check();
    expect(events()).toEqual([['machine', 'demo-web', 'ok', 'off']]);
  });

  it('records what appears and what disappears', async () => {
    const monitor = monitorFor(history);
    answer = () => Promise.resolve({ ...base, alerts: [] });
    await monitor.check();
    answer = () => Promise.resolve({ ...base, sites: base.sites.slice(1) });
    await monitor.check();
    expect(events()).toEqual([
      ['site', 'Demo shop', 'ok', null],
      ['alert', 'demo-database is running out of disk space', null, 'warning'],
    ]);
  });

  it('forgets events after a year', async () => {
    const monitor = monitorFor(history);
    await monitor.check();
    answer = () => Promise.resolve(withWeb('critical'));
    await monitor.check();
    time += 400 * 86_400_000;
    answer = () => Promise.resolve(base);
    await monitor.check();
    expect(events()).toEqual([['machine', 'demo-web', 'critical', 'ok']]);
  });
});
