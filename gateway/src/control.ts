import { DatabaseSync } from 'node:sqlite';
import type { State } from './model.js';
import { overallStatus } from './state.js';

/** What the owner decided on the phone: known alerts, and what should stay quiet. */
export class Control {
  readonly #db: DatabaseSync;
  readonly #now: () => Date;

  constructor(path: string, now: () => Date = () => new Date()) {
    this.#now = now;
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS acknowledged (id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE IF NOT EXISTS mutes (key TEXT PRIMARY KEY, until INTEGER NOT NULL) STRICT;
    `);
  }

  acknowledge(alertId: string): void {
    this.#db.prepare('INSERT OR IGNORE INTO acknowledged (id) VALUES (?)').run(alertId);
  }

  /** `all`, or `site:<id>`. Zero minutes ends it. */
  mute(key: string, minutes: number): void {
    if (minutes === 0) {
      this.#db.prepare('DELETE FROM mutes WHERE key = ?').run(key);
      return;
    }
    this.#db
      .prepare(
        `INSERT INTO mutes (key, until) VALUES (?, ?)
         ON CONFLICT DO UPDATE SET until = excluded.until`,
      )
      .run(key, this.#now().getTime() + minutes * 60_000);
  }

  apply(state: State): State {
    const acknowledged = new Set(
      this.#db
        .prepare('SELECT id FROM acknowledged')
        .all()
        .map((row) => String(row.id)),
    );
    const present = new Set(state.alerts.map((alert) => alert.id));
    // An alert that comes back later is a new one. Only a full view can tell.
    if (state.sources.length > 0 && state.sources.every((source) => source.status === 'ok')) {
      for (const id of acknowledged) {
        if (!present.has(id)) this.#db.prepare('DELETE FROM acknowledged WHERE id = ?').run(id);
      }
    }
    const now = this.#now().getTime();
    const mutes = new Map(
      this.#db
        .prepare('SELECT key, until FROM mutes WHERE until > ?')
        .all(now)
        .map((row) => [String(row.key), new Date(Number(row.until)).toISOString()]),
    );
    const next = {
      ...state,
      mutedUntil: mutes.get('all') ?? null,
      sites: state.sites.map((site) => ({
        ...site,
        mutedUntil: mutes.get(`site:${site.id}`) ?? null,
      })),
      alerts: state.alerts.map((alert) =>
        acknowledged.has(alert.id) ? { ...alert, acknowledged: true } : alert,
      ),
    };
    return { ...next, overall: overallStatus(next) };
  }

  close(): void {
    this.#db.close();
  }
}
