import type { State } from './model.js';

/** One notification on the phone. A later one with the same key replaces it. */
export interface Message {
  key: string;
  level: 'critical' | 'warning' | 'resolved' | 'cancel';
  title: string;
  body: string;
  /** When the problem began. The phone shows it in its own time zone. */
  since: string;
  /** Updates the notification without a sound. */
  silent: boolean;
}

interface Problem {
  label: string;
  /** Since when it has been fine again. It leaves the outage after a while. */
  okSince: number | null;
}

interface Memory {
  outage: {
    startedAt: number;
    problems: Record<string, Problem>;
    lastSound: number;
    reminders: number;
    lastText: string;
    /** The owner has seen it. No more reminders, unless something new falls. */
    seen?: boolean;
  } | null;
  /** Alerts the phones were told about. */
  alerts: Record<string, { title: string; severity: string; since: string }>;
}

export interface MemoryStore {
  load(): string | null;
  save(value: string): void;
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** A source can miss one read. Kuma has already retried before it calls a site down. */
const SOURCE_DELAY = 60 * SECOND;
const SITE_DELAY = 20 * SECOND;
/** Things that fail together rarely fail in the same second. */
const GATHERING = 3 * MINUTE;
/** Short returns do not end an outage, or a flapping line would ring all night. */
const RECOVERY = 2 * MINUTE;
const REMINDERS = [60 * MINUTE, 6 * 60 * MINUTE];
const MANY_ALERTS = 3;

const SOURCE_NAMES: Record<string, string> = {
  pulse: 'Pulse',
  kuma: 'Uptime Kuma',
  proxmox: 'Proxmox',
  hosting: 'The hosting server',
};

/**
 * Decides what is worth a notification. Everything that stops answering belongs
 * to one outage with one notification, whatever the number of sites. Other alerts
 * get their own.
 */
export class Notifier {
  readonly #store: MemoryStore;
  readonly #send: (message: Message) => void;
  readonly #now: () => Date;
  readonly #pending = new Map<string, { label: string; since: number }>();
  #memory: Memory;

  constructor(
    store: MemoryStore,
    send: (message: Message) => void,
    now: () => Date = () => new Date(),
  ) {
    this.#store = store;
    this.#send = send;
    this.#now = now;
    this.#memory = parseMemory(store.load());
  }

  get outage(): State['outage'] {
    const { outage } = this.#memory;
    return (
      outage && {
        startedAt: new Date(outage.startedAt).toISOString(),
        acknowledged: outage.seen === true,
      }
    );
  }

  acknowledgeOutage(): void {
    if (!this.#memory.outage) return;
    this.#memory.outage.seen = true;
    this.#store.save(JSON.stringify(this.#memory));
  }

  update(full: State): void {
    // Nothing is lost: what is still wrong afterwards is announced then.
    if (full.mutedUntil) return;
    const state = { ...full, sites: full.sites.filter((site) => !site.mutedUntil) };
    const before = JSON.stringify(this.#memory);
    const now = this.#now().getTime();
    this.#forgetMuted(full);
    this.#updateOutage(state, now);
    this.#updateAlerts(state);
    const after = JSON.stringify(this.#memory);
    if (after !== before) this.#store.save(after);
  }

  /** A muted site leaves an outage without a word, because it did not recover. */
  #forgetMuted(state: State): void {
    const { outage } = this.#memory;
    if (!outage) return;
    const muted = new Set(state.sites.filter((s) => s.mutedUntil).map((s) => `site:${s.id}`));
    const left = Object.entries(outage.problems).filter(([key]) => !muted.has(key));
    outage.problems = Object.fromEntries(left);
    if (left.length > 0) return;
    this.#memory.outage = null;
    this.#send({
      key: 'outage',
      level: 'cancel',
      title: '',
      body: '',
      since: new Date(outage.startedAt).toISOString(),
      silent: true,
    });
  }

  #updateOutage(state: State, now: number): void {
    const failing = failures(state);
    const known = this.#memory.outage?.problems ?? {};

    for (const key of this.#pending.keys()) if (!failing.has(key)) this.#pending.delete(key);
    for (const [key, label] of failing) {
      if (!known[key] && !this.#pending.has(key)) this.#pending.set(key, { label, since: now });
    }
    const confirmed = [...this.#pending].some(
      ([key, { since }]) => now - since >= (key.startsWith('source:') ? SOURCE_DELAY : SITE_DELAY),
    );

    let outage = this.#memory.outage;
    let sound = false;
    if (confirmed) {
      const since = Math.min(...[...this.#pending.values()].map((problem) => problem.since));
      if (!outage) {
        outage = { startedAt: since, problems: {}, lastSound: now, reminders: 0, lastText: '' };
        this.#memory.outage = outage;
        sound = true;
      } else if (now - outage.startedAt > GATHERING) {
        sound = true;
      }
      delete outage.seen;
      for (const [key, { label }] of this.#pending) {
        outage.problems[key] = { label, okSince: null };
      }
      this.#pending.clear();
    }
    if (!outage) return;

    for (const [key, problem] of Object.entries(outage.problems)) {
      if (failing.has(key) || !provenFine(key, state)) problem.okSince = null;
      else problem.okSince ??= now;
    }
    const left = Object.entries(outage.problems).filter(
      ([, problem]) => problem.okSince === null || now - problem.okSince < RECOVERY,
    );
    const since = new Date(outage.startedAt).toISOString();

    if (left.length === 0) {
      const end = Math.max(...Object.values(outage.problems).map((p) => p.okSince ?? now));
      const names = Object.values(outage.problems).map((problem) => problem.label);
      this.#memory.outage = null;
      this.#send({
        key: 'outage',
        level: 'resolved',
        title: 'Everything answers again',
        body: `It lasted ${duration(end - outage.startedAt)}: ${enumerate(names)}`,
        since,
        silent: false,
      });
      return;
    }

    outage.problems = Object.fromEntries(left);
    const down = left.filter(([, problem]) => problem.okSince === null);
    // Everything looks fine, but not for long enough to say so.
    if (down.length === 0) return;

    const wait = REMINDERS[Math.min(outage.reminders, REMINDERS.length - 1)] ?? 0;
    if (!sound && !outage.seen && now - outage.lastSound >= wait) {
      sound = true;
      outage.reminders += 1;
    }
    const { title, body } = describe(down);
    const text = `${title}\n${body}`;
    if (!sound && text === outage.lastText) return;
    outage.lastText = text;
    if (sound) outage.lastSound = now;
    this.#send({ key: 'outage', level: 'critical', title, body, since, silent: !sound });
  }

  #updateAlerts(state: State): void {
    // While a server is out of reach, alerts about it are guesses. They wait.
    if (
      state.sources.some(
        (source) => (source.id === 'pulse' || source.id === 'proxmox') && source.status !== 'ok',
      )
    )
      return;

    const told = this.#memory.alerts;
    const wanted = state.alerts.filter(
      (alert) => !alert.acknowledged && alert.severity !== 'info' && alert.category === 'resource',
    );
    const fresh = wanted.filter((alert) => told[alert.id]?.severity !== alert.severity);
    for (const alert of fresh) {
      told[alert.id] = { title: alert.title, severity: alert.severity, since: alert.startedAt };
    }
    if (fresh.length > MANY_ALERTS) {
      this.#send({
        key: 'alerts',
        level: fresh.some((alert) => alert.severity === 'critical') ? 'critical' : 'warning',
        title: `${fresh.length} new alerts`,
        body: enumerate(fresh.map((alert) => alert.title)),
        since: fresh.map((alert) => alert.startedAt).sort()[0] ?? this.#now().toISOString(),
        silent: false,
      });
    } else {
      for (const alert of fresh) {
        this.#send({
          key: `alert:${alert.id}`,
          level: alert.severity === 'critical' ? 'critical' : 'warning',
          title: alert.title,
          body: alert.detail ?? '',
          since: alert.startedAt,
          silent: false,
        });
      }
    }

    const current = new Map(state.alerts.map((alert) => [alert.id, alert]));
    for (const [id, alert] of Object.entries(told)) {
      const now = current.get(id);
      if (now && !now.acknowledged) continue;
      delete told[id];
      this.#send({
        key: `alert:${id}`,
        level: now ? 'cancel' : 'resolved',
        title: `Resolved: ${alert.title}`,
        body: '',
        since: alert.since,
        silent: true,
      });
    }
  }
}

function failures(state: State): Map<string, string> {
  return new Map([
    ...state.sources
      .filter((source) => source.status !== 'ok')
      .map((source): [string, string] => [
        `source:${source.id}`,
        SOURCE_NAMES[source.id] ?? source.id,
      ]),
    ...state.sites
      .filter((site) => site.status === 'critical')
      .map((site): [string, string] => [`site:${site.id}`, site.name]),
  ]);
}

/** Silence is not recovery: a site is fine only when a working Kuma says so. */
function provenFine(key: string, state: State): boolean {
  if (key.startsWith('source:')) return true;
  const kuma = state.sources.find((source) => source.id === 'kuma');
  if (kuma && kuma.status !== 'ok') return false;
  const site = state.sites.find((candidate) => `site:${candidate.id}` === key);
  return site?.status !== 'unknown';
}

function describe(down: readonly [string, Problem][]): { title: string; body: string } {
  const labels = (prefix: string) =>
    down.filter(([key]) => key.startsWith(prefix)).map(([, problem]) => problem.label);
  const sites = labels('site:');
  const sources = labels('source:');
  const serverLost = down.some(([key]) => key === 'source:proxmox' || key === 'source:pulse');

  if (serverLost && sites.length > 0) {
    return {
      title: 'The server or its internet is down',
      body: `Not answering: ${enumerate([...sources, ...sites])}`,
    };
  }
  if (sites.length === 0) {
    return {
      title: `${enumerate(sources)} cannot be checked`,
      body: 'Until it answers, the state of what it watches is not known.',
    };
  }
  const others = sources.length > 0 ? `\nCannot be checked: ${enumerate(sources)}` : '';
  return sites.length === 1
    ? { title: `${sites[0]} is down`, body: others.trim() }
    : { title: `${sites.length} sites are down`, body: enumerate(sites) + others };
}

function enumerate(names: readonly string[]): string {
  const shown = names.slice(0, 8).join(', ');
  return names.length > 8 ? `${shown} and ${names.length - 8} more` : shown;
}

function duration(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / MINUTE));
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function parseMemory(text: string | null): Memory {
  try {
    if (text) return JSON.parse(text) as Memory;
  } catch {
    // A damaged note only means that something may be announced twice.
  }
  return { outage: null, alerts: {} };
}
