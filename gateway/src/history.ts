import { DatabaseSync } from 'node:sqlite';
import type { HistoryEvent } from './model.js';
import type { Reading } from './state.js';

const KEEP_DAYS = 365;

interface Item {
  kind: HistoryEvent['kind'];
  itemId: string;
  name: string;
  status: string;
}

interface Row extends Item {
  source: string;
}

/**
 * Remembers every change of status. Charts are not stored here, Pulse already
 * keeps those.
 */
export class History {
  readonly #db: DatabaseSync;

  constructor(path: string) {
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS items (
        source TEXT NOT NULL, kind TEXT NOT NULL, itemId TEXT NOT NULL,
        name TEXT NOT NULL, status TEXT NOT NULL,
        PRIMARY KEY (source, kind, itemId)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL,
        itemId TEXT NOT NULL, name TEXT NOT NULL, "from" TEXT, "to" TEXT
      ) STRICT;
      CREATE INDEX IF NOT EXISTS events_at ON events (at);
    `);
  }

  /**
   * Compares the readings with what was last stored. When a source goes silent
   * that is one event for the source, not one for each thing it watches.
   */
  record(readings: readonly Reading[], at: Date): void {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      let changed = false;
      for (const reading of readings) {
        if (this.#recordSource(reading, at.toISOString())) changed = true;
      }
      if (changed) {
        const limit = new Date(at.getTime() - KEEP_DAYS * 86_400_000).toISOString();
        this.#db.prepare('DELETE FROM events WHERE at < ?').run(limit);
      }
      this.#db.exec('COMMIT');
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  #recordSource({ source, health, snapshot }: Reading, at: string): boolean {
    const stored = this.#db
      .prepare('SELECT source, kind, itemId, name, status FROM items WHERE source = ?')
      .all(source.id) as unknown as Row[];
    const known = new Map(stored.map((row) => [`${row.kind}:${row.itemId}`, row]));
    // The first look at a source is the starting point, not a series of changes.
    const first = !known.has(`source:${source.id}`);

    const all: Item[] = [
      { kind: 'source', itemId: source.id, name: source.id, status: health.status },
      ...(snapshot?.machines ?? []).map((i) => item('machine', i)),
      ...(snapshot?.sites ?? []).map((i) => item('site', i)),
      ...(snapshot?.storages ?? []).map((i) => item('storage', i)),
      ...(snapshot?.alerts ?? []).map((a) =>
        item('alert', { id: a.id, name: a.title, status: a.severity }),
      ),
    ];
    const items = all.filter(
      // While the source itself is in trouble, its unknown items are that same event.
      (entry) => entry.kind === 'source' || health.status === 'ok' || entry.status !== 'unknown',
    );

    let changed = false;
    const event = (entry: Item, from: string | null, to: string | null) => {
      changed = true;
      this.#db
        .prepare(
          'INSERT INTO events (at, kind, itemId, name, "from", "to") VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(at, entry.kind, entry.itemId, entry.name, from, to);
    };

    for (const entry of items) {
      const key = `${entry.kind}:${entry.itemId}`;
      const before = known.get(key);
      known.delete(key);
      if (before?.status === entry.status && before.name === entry.name) continue;
      this.#db
        .prepare(
          `INSERT INTO items (source, kind, itemId, name, status) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT DO UPDATE SET name = excluded.name, status = excluded.status`,
        )
        .run(source.id, entry.kind, entry.itemId, entry.name, entry.status);
      if (!first && before?.status !== entry.status) {
        event(entry, before?.status ?? null, entry.status);
      }
    }

    // Only a source that sees everything can prove that something is gone.
    if (snapshot && health.status === 'ok') {
      for (const gone of known.values()) {
        this.#db
          .prepare('DELETE FROM items WHERE source = ? AND kind = ? AND itemId = ?')
          .run(source.id, gone.kind, gone.itemId);
        event(gone, gone.status, null);
      }
    }
    return changed;
  }

  /** Something the owner did, and what came of it. */
  note(entry: { itemId: string; name: string; by: string; what: string }, at = new Date()): void {
    this.#db
      .prepare(
        'INSERT INTO events (at, kind, itemId, name, "from", "to") VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(at.toISOString(), 'action', entry.itemId, entry.name, entry.by, entry.what);
  }

  /** Newest first. */
  events(limit: number, before?: number): HistoryEvent[] {
    return this.#db
      .prepare(
        `SELECT id, at, kind, itemId, name, "from", "to" FROM events
         WHERE id < ? ORDER BY id DESC LIMIT ?`,
      )
      .all(before ?? Number.MAX_SAFE_INTEGER, limit)
      .map((row) => ({ ...row })) as unknown as HistoryEvent[];
  }

  close(): void {
    this.#db.close();
  }
}

function item(kind: Item['kind'], entry: { id: string; name: string; status: string }): Item {
  return { kind, itemId: entry.id, name: entry.name, status: entry.status };
}
