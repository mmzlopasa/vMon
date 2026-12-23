import { describe, expect, it } from 'vitest';
import { State } from '../src/model.js';
import { mockSource } from '../src/sources/mock.js';
import type { Snapshot, Source } from '../src/sources/source.js';
import { collectState } from '../src/state.js';

const now = () => new Date('2026-01-01T12:00:00.000Z');
const empty: Snapshot = { machines: [], sites: [], alerts: [] };
const source = (id: string, read: Source['read']): Source => ({ id, demo: true, read });
const healthy = source('healthy', () => Promise.resolve(empty));

const site = (status: Snapshot['sites'][number]['status']) =>
  source('sites', () =>
    Promise.resolve({
      ...empty,
      sites: [{ id: '1', name: 'x', status, responseMs: null, certificateDaysLeft: null }],
    }),
  );

describe('collectState', () => {
  it('is ok only when every source answers', async () => {
    expect((await collectState([healthy], now)).overall).toBe('ok');
  });

  it('is unknown, never ok, when a source fails', async () => {
    const broken = source('broken', () => Promise.reject(new Error('http://user:secret@host')));
    const state = await collectState([healthy, broken], now);
    expect(state.overall).toBe('unknown');
    expect(state.sources.map((s) => s.status)).toEqual(['ok', 'unknown']);
    expect(JSON.stringify(state)).not.toContain('secret');
  });

  it('is unknown when a source hangs, and aborts it', async () => {
    let aborted = false;
    const hanging = source('hanging', (signal) => {
      signal.addEventListener('abort', () => (aborted = true));
      return new Promise(() => undefined);
    });
    const state = await collectState([hanging], now, 20);
    expect(state.overall).toBe('unknown');
    expect(aborted).toBe(true);
  });

  it('is unknown when there is nothing to ask', async () => {
    expect((await collectState([], now)).overall).toBe('unknown');
  });

  it('keeps a critical problem visible when another source fails', async () => {
    const broken = source('broken', () => Promise.reject(new Error('x')));
    expect((await collectState([site('critical'), broken], now)).overall).toBe('critical');
  });

  it.each([
    ['unknown', 'unknown'],
    ['warning', 'warning'],
    ['off', 'ok'],
  ] as const)('maps a %s item to %s overall', async (status, overall) => {
    expect((await collectState([site(status)], now)).overall).toBe(overall);
  });

  it('labels mock data as demo and matches the schema', async () => {
    const state = await collectState([mockSource(now)], now);
    expect(State.parse(state).demo).toBe(true);
  });
});
