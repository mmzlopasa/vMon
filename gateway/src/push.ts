import { createCipheriv, randomBytes, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { Devices } from './devices.js';
import type { MemoryStore, Message } from './notifier.js';

const PACKAGE = 'dev.scyde.vmon';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const KEEP_MS = 24 * 60 * 60_000;
const RETRY_MS = [5_000, 15_000, 60_000, 5 * 60_000];

const ServiceAccount = z.object({
  project_id: z.string().min(1),
  client_email: z.string().min(1),
  private_key: z.string().min(1),
});
const GoogleServices = z.object({
  project_info: z.object({ project_number: z.string().min(1), project_id: z.string().min(1) }),
  client: z.array(
    z.object({
      client_info: z.object({
        mobilesdk_app_id: z.string().min(1),
        android_client_info: z.object({ package_name: z.string() }),
      }),
      api_key: z.array(z.object({ current_key: z.string().min(1) })).min(1),
    }),
  ),
});

/** What the app needs to receive messages. None of it is secret. */
export interface FirebaseApp {
  projectId: string;
  senderId: string;
  appId: string;
  apiKey: string;
}

export interface Firebase {
  app: FirebaseApp;
  account: z.infer<typeof ServiceAccount>;
}

/** Reads the two files that the Firebase console offers for download. */
export function loadFirebase(folder: string): Firebase {
  const read = <T extends z.ZodType>(name: string, schema: T): z.infer<T> => {
    let json: unknown;
    try {
      json = JSON.parse(readFileSync(join(folder, name), 'utf8'));
    } catch {
      throw new Error(`Cannot read ${name} in the Firebase folder`);
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new Error(`${name} is not the expected Firebase file`);
    return parsed.data;
  };
  const account = read('service-account.json', ServiceAccount);
  const services = read('google-services.json', GoogleServices);
  const client = services.client.find(
    (entry) => entry.client_info.android_client_info.package_name === PACKAGE,
  );
  if (!client) throw new Error(`google-services.json has no Android app named ${PACKAGE}`);
  if (services.project_info.project_id !== account.project_id) {
    throw new Error('The two Firebase files belong to different projects');
  }
  return {
    account,
    app: {
      projectId: account.project_id,
      senderId: services.project_info.project_number,
      appId: client.client_info.mobilesdk_app_id,
      apiKey: client.api_key[0]?.current_key ?? '',
    },
  };
}

/** AES-256-GCM: 12 bytes of nonce, the text, 16 bytes of tag. */
export function encrypt(message: Message, key: string): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'base64'), nonce);
  cipher.setAAD(Buffer.from('vmon-push-v1'));
  // Firebase takes 4 KB, and nobody reads more on a lock screen.
  const text = JSON.stringify({
    ...message,
    title: message.title.slice(0, 200),
    body: message.body.slice(0, 1000),
  });
  const sealed = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, sealed, cipher.getAuthTag()]).toString('base64');
}

interface Row {
  id: number;
  deviceId: string;
  payload: string;
  createdAt: number;
}

/**
 * Sends messages through Firebase. They wait in the database until Google takes
 * them, so a broken line or a restart does not lose any. The content is encrypted
 * for each phone. Google sees only that something was sent.
 */
export class Push implements MemoryStore {
  readonly #db: DatabaseSync;
  readonly #devices: Devices;
  readonly #firebase: Firebase | null;
  readonly #onError: (message: string) => void;
  readonly #fetch: typeof fetch;
  #access: { token: string; expires: number } | null = null;
  #timer: NodeJS.Timeout | undefined;
  #busy = false;
  #failures = 0;
  #closed = false;

  constructor(options: {
    dbPath: string;
    devices: Devices;
    firebase: Firebase | null;
    onError?: (message: string) => void;
    fetch?: typeof fetch;
  }) {
    this.#devices = options.devices;
    this.#firebase = options.firebase;
    this.#onError = options.onError ?? (() => undefined);
    this.#fetch = options.fetch ?? fetch;
    this.#db = new DatabaseSync(options.dbPath);
    this.#db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS push_outbox (
        id INTEGER PRIMARY KEY AUTOINCREMENT, deviceId TEXT NOT NULL, key TEXT NOT NULL,
        payload TEXT NOT NULL, createdAt INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS notifier_memory (
        id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL
      ) STRICT;
    `);
  }

  get app(): FirebaseApp | null {
    return this.#firebase?.app ?? null;
  }

  load(): string | null {
    const row = this.#db.prepare('SELECT value FROM notifier_memory WHERE id = 1').get();
    return (row as { value: string } | undefined)?.value ?? null;
  }

  save(value: string): void {
    this.#db
      .prepare(
        `INSERT INTO notifier_memory (id, value) VALUES (1, ?)
         ON CONFLICT DO UPDATE SET value = excluded.value`,
      )
      .run(value);
  }

  /** To every phone, or to one. */
  send(message: Message, onlyDevice?: string): void {
    if (!this.#firebase) return;
    for (const target of this.#devices.pushTargets()) {
      if (onlyDevice && target.deviceId !== onlyDevice) continue;
      // An older message with the same key has nothing left to say.
      this.#db
        .prepare('DELETE FROM push_outbox WHERE deviceId = ? AND key = ?')
        .run(target.deviceId, message.key);
      this.#db
        .prepare('INSERT INTO push_outbox (deviceId, key, payload, createdAt) VALUES (?, ?, ?, ?)')
        .run(target.deviceId, message.key, JSON.stringify(message), Date.now());
    }
    this.start();
  }

  /** Sends what is waiting, also from before a restart. */
  start(): void {
    clearTimeout(this.#timer);
    void this.#flush();
  }

  close(): void {
    this.#closed = true;
    clearTimeout(this.#timer);
    this.#db.close();
  }

  async #flush(): Promise<void> {
    if (this.#busy || this.#closed || !this.#firebase) return;
    this.#busy = true;
    try {
      for (;;) {
        const row = this.#db.prepare('SELECT * FROM push_outbox ORDER BY id LIMIT 1').get() as
          Row | undefined;
        if (!row) break;
        const done = Date.now() - row.createdAt > KEEP_MS || (await this.#deliver(row));
        if (this.#closed) return;
        if (!done) {
          const wait = RETRY_MS[Math.min(this.#failures, RETRY_MS.length - 1)];
          this.#failures += 1;
          this.#timer = setTimeout(() => void this.#flush(), wait);
          return;
        }
        this.#failures = 0;
        this.#db.prepare('DELETE FROM push_outbox WHERE id = ?').run(row.id);
      }
    } finally {
      this.#busy = false;
    }
  }

  /** False means: try again later. */
  async #deliver(row: Row): Promise<boolean> {
    const target = this.#devices.pushTargets().find((entry) => entry.deviceId === row.deviceId);
    if (!target || !this.#firebase) return true;
    const message = JSON.parse(row.payload) as Message;
    let response: Response;
    try {
      const token = await this.#accessToken(this.#firebase);
      const project = encodeURIComponent(this.#firebase.account.project_id);
      response = await this.#fetch(
        `https://fcm.googleapis.com/v1/projects/${project}/messages:send`,
        {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            message: {
              token: target.token,
              data: { d: encrypt(message, target.key) },
              android: { priority: message.level === 'cancel' ? 'NORMAL' : 'HIGH', ttl: '86400s' },
            },
          }),
          signal: AbortSignal.timeout(15_000),
        },
      );
    } catch (error) {
      this.#onError(error instanceof PushError ? error.message : 'Firebase could not be reached');
      return false;
    }
    if (response.ok) return true;
    this.#onError(`Firebase answered ${response.status}`);
    const reason = await response.text().catch(() => '');
    if (response.status === 404 || reason.includes('SENDER_ID_MISMATCH')) {
      // The app was removed from that phone, or belongs to another Firebase project.
      this.#devices.removePush(row.deviceId, target.token);
      return true;
    }
    if (response.status === 401) this.#access = null;
    // The rest of 4xx will not get better by repeating.
    return response.status === 400;
  }

  async #accessToken({ account }: Firebase): Promise<string> {
    if (this.#access && this.#access.expires > Date.now()) return this.#access.token;
    const seconds = Math.floor(Date.now() / 1000);
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
      iss: account.client_email,
      scope: SCOPE,
      aud: TOKEN_URL,
      iat: seconds,
      exp: seconds + 3600,
    })}`;
    const signature = sign('sha256', Buffer.from(unsigned), account.private_key);
    const response = await this.#fetch(TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${unsigned}.${signature.toString('base64url')}`,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      throw new PushError(`Google refused the service account (${response.status})`);
    }
    const answer = (await response.json()) as { access_token: string; expires_in: number };
    this.#access = {
      token: answer.access_token,
      expires: Date.now() + (answer.expires_in - 300) * 1000,
    };
    return answer.access_token;
  }
}

class PushError extends Error {}
