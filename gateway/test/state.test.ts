import { describe, expect, it } from 'vitest';
import { State } from '../src/model.js';
import { mockSource } from '../src/sources/mock.js';
import { emptySnapshot, type Snapshot, type Source } from '../src/sources/source.js';
import { buildState, readSources } from '../src/state.js';

const now = () => new Date('2026-01-01T12:00:00.000Z');
const source = (id: string, read: Source['read']): Source => ({ id, demo: true, read });
const healthy = source('healthy', () => Promise.resolve(emptySnapshot()));
const broken = source('broken', () => Promise.reject(new Error('http://user:secret@host')));

const collect = async (sources: Source[], timeoutMs?: number) =>
  buildState(await readSources(sources, now, timeoutMs), now());

const site = (status: Snapshot['sites'][number]['status']) =>
  source('sites', () =>
    Promise.resolve({
      ...emptySnapshot(),
      sites: [
        {
          id: '1',
          name: 'x',
          status,
          responseMs: null,
          certificateDaysLeft: null,
          mutedUntil: null,
        },
      ],
    }),
  );

const alert = (severity: 'info' | 'warning' | 'critical', acknowledged: boolean) =>
  source('alerts', () =>
    Promise.resolve({
      ...emptySnapshot(),
      alerts: [
        {
          id: '1',
          severity,
          title: 'x',
          detail: null,
          startedAt: now().toISOString(),
          acknowledged,
          category: 'resource' as const,
        },
      ],
    }),
  );

describe('state', () => {
  it('is ok only when every source answers', async () => {
    expect((await collect([healthy])).overall).toBe('ok');
  });

  it('is unknown, never ok, when a source fails', async () => {
    const state = await collect([healthy, broken]);
    expect(state.overall).toBe('unknown');
    expect(state.sources.map((s) => s.status)).toEqual(['ok', 'unknown']);
    expect(JSON.stringify(state)).not.toContain('secret');
  });

  it('is unknown when a source answers but cannot see everything', async () => {
    const partial = source('partial', () =>
      Promise.resolve({ ...emptySnapshot(), problem: 'Half of it is missing' }),
    );
    expect((await collect([partial])).overall).toBe('unknown');
  });

  it('is unknown when a source hangs, and aborts it', async () => {
    let aborted = false;
    const hanging = source('hanging', (signal) => {
      signal.addEventListener('abort', () => (aborted = true));
      return new Promise(() => undefined);
    });
    const state = await collect([hanging], 20);
    expect(state.overall).toBe('unknown');
    expect(state.sources[0]?.message).toMatch(/in time/);
    expect(aborted).toBe(true);
  });

  it('is unknown when there is nothing to ask', async () => {
    expect((await collect([])).overall).toBe('unknown');
  });

  it('keeps a critical problem visible when another source fails', async () => {
    expect((await collect([site('critical'), broken])).overall).toBe('critical');
  });

  it.each([
    ['unknown', 'unknown'],
    ['warning', 'warning'],
    ['off', 'ok'],
  ] as const)('maps a %s item to %s overall', async (status, overall) => {
    expect((await collect([site(status)])).overall).toBe(overall);
  });

  it('never turns an acknowledged critical alert into ok', async () => {
    expect((await collect([alert('critical', false)])).overall).toBe('critical');
    expect((await collect([alert('critical', true)])).overall).toBe('warning');
  });

  it('labels mock data as demo and matches the schema', async () => {
    const state = await collect([mockSource(now)]);
    expect(State.parse(state).demo).toBe(true);
  });
});
