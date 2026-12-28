import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const CODE_MS = 10 * 60_000;
const CHALLENGE_MS = 60_000;
const SESSION_MS = 60 * 60_000;
const MAX_CHALLENGES = 1000;

export interface Device {
  id: string;
  name: string;
  createdAt: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
}

/**
 * Paired phones. A phone proves itself with a private key that never leaves its
 * hardware, so this file holds nothing that could be used to sign in.
 */
export class Devices {
  readonly #db: DatabaseSync;
  readonly #now: () => Date;
  // Sessions and challenges live in memory. After a restart phones sign in again.
  readonly #challenges = new Map<string, number>();
  readonly #sessions = new Map<string, { deviceId: string; expires: number }>();

  constructor(path: string, now: () => Date = () => new Date()) {
    this.#now = now;
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, publicKey TEXT NOT NULL,
        createdAt TEXT NOT NULL, lastSeenAt TEXT, revokedAt TEXT
      ) STRICT;
      CREATE TABLE IF NOT EXISTS pairing_codes (
        hash TEXT PRIMARY KEY, expires INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS push_targets (
        deviceId TEXT PRIMARY KEY, token TEXT NOT NULL, key TEXT NOT NULL
      ) STRICT;
    `);
  }

  /** A code for one phone. It works once and for ten minutes. */
  createCode(): string {
    const now = this.#now().getTime();
    const code = randomBytes(24).toString('base64url');
    this.#db.prepare('DELETE FROM pairing_codes WHERE expires <= ?').run(now);
    this.#db
      .prepare('INSERT INTO pairing_codes (hash, expires) VALUES (?, ?)')
      .run(hash(code), now + CODE_MS);
    return code;
  }

  /** Returns the id of the new device, or null when anything does not add up. */
  pair(input: { code: string; name: string; publicKey: string; signature: string }): string | null {
    if (!verified(input.publicKey, `vmon-pair-v1\n${input.code}`, input.signature)) return null;
    const used = this.#db
      .prepare('DELETE FROM pairing_codes WHERE hash = ? AND expires > ?')
      .run(hash(input.code), this.#now().getTime());
    if (Number(used.changes) !== 1) return null;
    const id = randomUUID();
    this.#db
      .prepare('INSERT INTO devices (id, name, publicKey, createdAt) VALUES (?, ?, ?, ?)')
      .run(id, input.name, input.publicKey, this.#now().toISOString());
    return id;
  }

  createChallenge(): string {
    const now = this.#now().getTime();
    for (const [value, expires] of this.#challenges) {
      if (expires > now && this.#challenges.size < MAX_CHALLENGES) break;
      this.#challenges.delete(value);
    }
    const challenge = randomBytes(32).toString('base64url');
    this.#challenges.set(challenge, now + CHALLENGE_MS);
    return challenge;
  }

  /** `refused` means the device is not, or no longer, paired. */
  signIn(input: {
    deviceId: string;
    challenge: string;
    signature: string;
  }): { token: string; expiresInSeconds: number } | 'invalid' | 'refused' {
    const now = this.#now();
    const expires = this.#challenges.get(input.challenge);
    this.#challenges.delete(input.challenge);
    if (expires === undefined || expires <= now.getTime()) return 'invalid';

    const row = this.#db
      .prepare('SELECT publicKey FROM devices WHERE id = ? AND revokedAt IS NULL')
      .get(input.deviceId) as { publicKey: string } | undefined;
    if (!row) return 'refused';
    if (!verified(row.publicKey, `vmon-session-v1\n${input.challenge}`, input.signature)) {
      return 'invalid';
    }

    for (const [key, session] of this.#sessions) {
      if (session.expires <= now.getTime()) this.#sessions.delete(key);
    }
    const token = randomBytes(32).toString('base64url');
    this.#sessions.set(hash(token), {
      deviceId: input.deviceId,
      expires: now.getTime() + SESSION_MS,
    });
    this.#db
      .prepare('UPDATE devices SET lastSeenAt = ? WHERE id = ?')
      .run(now.toISOString(), input.deviceId);
    return { token, expiresInSeconds: SESSION_MS / 1000 };
  }

  /** A fresh signature for one deed, so a stolen session cannot do anything. */
  confirm(input: {
    deviceId: string;
    challenge: string;
    deed: string;
    signature: string;
  }): boolean {
    const expires = this.#challenges.get(input.challenge);
    this.#challenges.delete(input.challenge);
    if (expires === undefined || expires <= this.#now().getTime()) return false;
    const row = this.#db
      .prepare('SELECT publicKey FROM devices WHERE id = ? AND revokedAt IS NULL')
      .get(input.deviceId) as { publicKey: string } | undefined;
    const message = `vmon-action-v1\n${input.challenge}\n${input.deed}`;
    return !!row && verified(row.publicKey, message, input.signature);
  }

  nameOf(deviceId: string): string {
    const row = this.#db.prepare('SELECT name FROM devices WHERE id = ?').get(deviceId);
    return String((row as { name: string } | undefined)?.name ?? 'unknown phone');
  }

  /** The device behind a token. Revoking works at once, not when a token expires. */
  authenticate(token: string): string | null {
    const session = this.#sessions.get(hash(token));
    if (!session || session.expires <= this.#now().getTime()) return null;
    return this.isActive(session.deviceId) ? session.deviceId : null;
  }

  isActive(deviceId: string): boolean {
    return (
      this.#db.prepare('SELECT 1 FROM devices WHERE id = ? AND revokedAt IS NULL').get(deviceId) !==
      undefined
    );
  }

  /** Where to send notifications for this phone, and the key to encrypt them with. */
  setPush(deviceId: string, token: string, key: string): void {
    this.#db
      .prepare(
        `INSERT INTO push_targets (deviceId, token, key) VALUES (?, ?, ?)
         ON CONFLICT DO UPDATE SET token = excluded.token, key = excluded.key`,
      )
      .run(deviceId, token, key);
  }

  /** Only when the phone has not sent a newer token in the meantime. */
  removePush(deviceId: string, token: string): void {
    this.#db
      .prepare('DELETE FROM push_targets WHERE deviceId = ? AND token = ?')
      .run(deviceId, token);
  }

  /** Never includes a revoked phone. */
  pushTargets(): { deviceId: string; token: string; key: string }[] {
    return this.#db
      .prepare(
        `SELECT deviceId, token, key FROM push_targets
         JOIN devices ON devices.id = deviceId WHERE revokedAt IS NULL`,
      )
      .all() as unknown as { deviceId: string; token: string; key: string }[];
  }

  list(): Device[] {
    return this.#db
      .prepare('SELECT id, name, createdAt, lastSeenAt, revokedAt FROM devices ORDER BY createdAt')
      .all()
      .map((row) => ({ ...row })) as unknown as Device[];
  }

  revoke(deviceId: string): boolean {
    const result = this.#db
      .prepare('UPDATE devices SET revokedAt = ? WHERE id = ? AND revokedAt IS NULL')
      .run(this.#now().toISOString(), deviceId);
    return Number(result.changes) === 1;
  }

  close(): void {
    this.#db.close();
  }
}

const hash = (value: string): string => createHash('sha256').update(value).digest('hex');

/** The key is a P-256 public key (SPKI) and the signature is ECDSA with SHA-256. */
function verified(publicKey: string, message: string, signature: string): boolean {
  try {
    const key = createPublicKey({
      key: Buffer.from(publicKey, 'base64'),
      format: 'der',
      type: 'spki',
    });
    if (key.asymmetricKeyType !== 'ec') return false;
    if (key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') return false;
    return verify('sha256', Buffer.from(message), key, Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}
