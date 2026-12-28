import { beforeEach, describe, expect, it } from 'vitest';
import type { Alert, State } from '../src/model.js';
import { Notifier, type Message } from '../src/notifier.js';

const SITES = ['Shop', 'Photos', 'Video', 'Panel', 'Tunnel'];
const START = Date.parse('2026-01-01T03:00:00.000Z');

let seconds: number;
let sent: Message[];
let memory: string | null;
let notifier: Notifier;

const create = () =>
  new Notifier(
    { load: () => memory, save: (value) => (memory = value) },
    (message) => sent.push(message),
    () => new Date(START + seconds * 1000),
  );

interface Situation {
  down?: string[];
  lost?: string[];
  alerts?: Alert[];
}
const state = ({ down = [], lost = [], alerts = [] }: Situation): State => ({
  schemaVersion: 1,
  demo: false,
  generatedAt: new Date(START).toISOString(),
  overall: 'ok',
  sources: ['pulse', 'kuma', 'proxmox'].map((id) => ({
    id,
    status: lost.includes(id) ? 'unknown' : 'ok',
    checkedAt: new Date(START).toISOString(),
    message: null,
    measuredAt: null,
  })),
  machines: [],
  sites: SITES.map((name) => ({
    id: name,
    name,
    status: lost.includes('kuma') ? 'unknown' : down.includes(name) ? 'critical' : 'ok',
    responseMs: null,
    certificateDaysLeft: null,
    mutedUntil: null,
  })),
  storages: [],
  alerts,
  hosting: null,
  outage: null,
  mutedUntil: null,
  features: { charts: false, monitors: false },
});
const alert = (id: string, extra: Partial<Alert> = {}): Alert => ({
  id,
  severity: 'warning',
  title: `Problem ${id}`,
  detail: null,
  startedAt: new Date(START).toISOString(),
  acknowledged: false,
  category: 'resource',
  ...extra,
});

/** Keeps a situation for a while, read every 15 seconds like the real thing. */
const hold = (duration: number, situation: Situation = {}) => {
  for (const end = seconds + duration; seconds < end; seconds += 15)
    notifier.update(state(situation));
};
const sounds = () => sent.filter((message) => !message.silent).map((m) => [m.level, m.title]);

beforeEach(() => {
  seconds = 0;
  sent = [];
  memory = null;
  notifier = create();
});

describe('outage', () => {
  it('rings once when everything falls, and once when it is back', () => {
    hold(60);
    // Pieces fail one after another, as on a real night.
    hold(75, { lost: ['pulse', 'proxmox'] });
    hold(60, { lost: ['pulse', 'proxmox'], down: SITES.slice(0, 2) });
    hold(240, { lost: ['pulse', 'proxmox'], down: SITES });
    hold(600);
    expect(sounds()).toEqual([
      ['critical', 'Pulse, Proxmox cannot be checked'],
      ['resolved', 'Everything answers again'],
    ]);
    const shown = sent.at(-2);
    expect(shown).toMatchObject({ title: 'The server or its internet is down', silent: true });
    expect(shown?.body).toContain('Tunnel');
    expect(sent.at(-1)?.body).toMatch(/^It lasted 6 min/);
    expect(new Set(sent.map((message) => message.key))).toEqual(new Set(['outage']));
  });

  it('treats a flapping line as one outage', () => {
    for (let i = 0; i < 6; i++) {
      hold(300, { lost: ['proxmox'], down: SITES });
      hold(90);
    }
    hold(300);
    expect(sounds().map(([level]) => level)).toEqual(['critical', 'resolved']);
  });

  it('keeps showing what did not come back, and reminds', () => {
    hold(300, { lost: ['proxmox'], down: SITES });
    hold(8 * 3600, { down: ['Tunnel'] });
    expect(sent.at(-1)).toMatchObject({ title: 'Tunnel is down' });
    // At the start, after one hour, and six hours after that.
    expect(sounds()).toHaveLength(3);
    hold(300);
    expect(sounds().at(-1)?.[0]).toBe('resolved');
  });

  it('rings again when something new falls later', () => {
    hold(900, { down: ['Shop'] });
    hold(60, { down: ['Shop', 'Video'] });
    expect(sounds().map(([, title]) => title)).toEqual(['Shop is down', '2 sites are down']);
  });

  it('ignores one missed read, and does not call silence a recovery', () => {
    hold(30, { lost: ['proxmox'] });
    hold(300);
    expect(sent).toEqual([]);
    hold(300, { down: ['Shop'] });
    hold(900, { lost: ['kuma'] });
    expect(sounds().map(([level]) => level)).not.toContain('resolved');
  });

  it('stops reminding once the owner knows, until something new falls', () => {
    hold(300, { down: ['Shop'] });
    notifier.acknowledgeOutage();
    expect(notifier.outage?.acknowledged).toBe(true);
    hold(8 * 3600, { down: ['Shop'] });
    expect(sounds()).toHaveLength(1);
    hold(60, { down: ['Shop', 'Video'] });
    expect(sounds()).toHaveLength(2);
    expect(notifier.outage?.acknowledged).toBe(false);
  });

  it('is quiet while muted, and tells afterwards what is still wrong', () => {
    const mutedUntil = new Date(START).toISOString();
    for (let i = 0; i < 20; i++, seconds += 15) {
      notifier.update({ ...state({ down: ['Shop'] }), mutedUntil });
    }
    expect(sent).toEqual([]);
    hold(60, { down: ['Shop'] });
    expect(sounds()).toHaveLength(1);
  });

  it('drops a muted site without calling it recovered', () => {
    hold(300, { down: ['Shop'] });
    const muted = state({ down: ['Shop'] });
    for (const site of muted.sites) if (site.name === 'Shop') site.mutedUntil = site.id;
    for (let i = 0; i < 20; i++, seconds += 15) notifier.update(muted);
    expect(sent.at(-1)).toMatchObject({ key: 'outage', level: 'cancel' });
    expect(sounds()).toHaveLength(1);
  });

  it('does not repeat itself after a restart', () => {
    hold(300, { down: ['Shop'] });
    notifier = create();
    hold(300, { down: ['Shop'] });
    expect(sent).toHaveLength(1);
    hold(300);
    expect(sent.at(-1)?.level).toBe('resolved');
  });
});

describe('alerts', () => {
  it('announces, resolves and forgets', () => {
    hold(60, { alerts: [alert('1')] });
    hold(60);
    expect(sent.map((m) => [m.key, m.level, m.silent])).toEqual([
      ['alert:1', 'warning', false],
      ['alert:1', 'resolved', true],
    ]);
  });

  it('rings again when it gets worse, and goes away when acknowledged', () => {
    hold(60, { alerts: [alert('1')] });
    hold(60, { alerts: [alert('1', { severity: 'critical' })] });
    hold(60, { alerts: [alert('1', { severity: 'critical', acknowledged: true })] });
    expect(sent.map((m) => m.level)).toEqual(['warning', 'critical', 'cancel']);
  });

  it('says nothing about acknowledged, informational and connection alerts', () => {
    const alerts = [
      alert('1', { acknowledged: true }),
      alert('2', { severity: 'info' }),
      alert('3', { severity: 'critical', category: 'connection' }),
    ];
    hold(120, { alerts });
    expect(sent).toEqual([]);
  });

  it('joins a flood into one', () => {
    hold(60, { alerts: ['1', '2', '3', '4', '5'].map((id) => alert(id)) });
    expect(sent.map((m) => m.title)).toEqual(['5 new alerts']);
  });

  it('waits while the server is out of reach', () => {
    hold(300, { lost: ['pulse'], alerts: [alert('1')] });
    expect(sent.map((m) => m.key)).toEqual(['outage']);
    hold(30, { alerts: [alert('1')] });
    expect(sent.at(-1)?.key).toBe('alert:1');
  });
});
