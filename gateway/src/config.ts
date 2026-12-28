import { z } from 'zod';
import type { ActionOptions } from './actions.js';

const Url = z
  .url({ protocol: /^https?$/, error: 'must be an http or https address' })
  .refine((value) => URL.canParse(value) && !new URL(value).username, 'must not hold a password')
  .transform((value) => value.replace(/\/+$/, ''));

const Common = z.object({
  VMON_HOST: z.string().min(1).default('127.0.0.1'),
  VMON_PORT: z.coerce.number().int().min(1).max(65_535).default(8080),
  VMON_LOG_LEVEL: z.enum(['silent', 'error', 'warn', 'info', 'debug']).default('info'),
  VMON_INTERVAL_SECONDS: z.coerce.number().int().min(5).max(300).default(15),
  /** While a phone is watching. */
  VMON_LIVE_INTERVAL_SECONDS: z.coerce.number().int().min(1).max(60).default(2),
  VMON_DB_PATH: z.string().min(1).default(':memory:'),
  /** Folder with the two Firebase files. Without it there are no notifications. */
  VMON_FIREBASE_DIR: z.string().min(1).optional(),
});

const PveToken = z.string().regex(/^[^=\s]+![^=\s]+=\S+$/, 'must look like user@realm!name=secret');

const Live = z.object({
  VMON_PULSE_URL: Url,
  VMON_PULSE_TOKEN: z.string().min(1),
  VMON_KUMA_URL: Url,
  VMON_KUMA_KEY: z.string().min(1),
  VMON_PROXMOX_URL: Url.optional(),
  VMON_KUMA_USER: z.string().min(1).optional(),
  VMON_KUMA_PASSWORD: z.string().min(1).optional(),
  VMON_WHM_URL: Url.optional(),
  VMON_WHM_USER: z.string().min(1).default('root'),
  VMON_WHM_TOKEN: z.string().min(1).optional(),
  /** A second token that may start, stop and back up guests. */
  VMON_PROXMOX_ACTION_TOKEN: PveToken.optional(),
  VMON_BACKUP_STORAGE: z
    .string()
    .regex(/^[A-Za-z][\w.-]*$/, 'must be the name of a storage')
    .optional(),
  VMON_PROTECTED_IDS: z
    .string()
    .regex(/^\d+( *, *\d+)*$/, 'must be numbers with commas between them')
    .transform((value) => value.split(',').map(Number))
    .optional(),
  /** user@realm!name=secret, with read only rights. */
  VMON_PROXMOX_TOKEN: PveToken.optional(),
});

const Env = z.discriminatedUnion(
  'VMON_MODE',
  [
    Common.extend({ VMON_MODE: z.literal('mock') }),
    Common.extend({ VMON_MODE: z.literal('live') }).extend(Live.shape),
  ],
  { error: 'must be "mock" or "live"' },
);

export interface LiveConfig {
  pulse: { url: string; token: string };
  kuma: { url: string; key: string };
  /** Optional: makes CPU and running state live. */
  proxmox: { url: string; token: string } | null;
  /** Optional: each of these switches on a part of the app. */
  kumaAdmin: { url: string; user: string; password: string } | null;
  whm: { url: string; user: string; token: string } | null;
  actions: ActionOptions | null;
}

export interface Config {
  /** Null in mock mode. */
  live: LiveConfig | null;
  host: string;
  port: number;
  logLevel: z.infer<typeof Common>['VMON_LOG_LEVEL'];
  intervalMs: number;
  liveIntervalMs: number;
  dbPath: string;
  firebaseDir: string | null;
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  // An empty line in the env file means the same as no line.
  const filled = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));
  const parsed = Env.safeParse(filled);
  if (!parsed.success) {
    // Names and reasons only. Values may be secrets.
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration: ${problems.join('; ')}`);
  }
  const { data } = parsed;
  return {
    live:
      data.VMON_MODE === 'live'
        ? {
            pulse: { url: data.VMON_PULSE_URL, token: data.VMON_PULSE_TOKEN },
            kuma: { url: data.VMON_KUMA_URL, key: data.VMON_KUMA_KEY },
            proxmox:
              data.VMON_PROXMOX_URL && data.VMON_PROXMOX_TOKEN
                ? { url: data.VMON_PROXMOX_URL, token: data.VMON_PROXMOX_TOKEN }
                : null,
            kumaAdmin:
              data.VMON_KUMA_USER && data.VMON_KUMA_PASSWORD
                ? {
                    url: data.VMON_KUMA_URL,
                    user: data.VMON_KUMA_USER,
                    password: data.VMON_KUMA_PASSWORD,
                  }
                : null,
            whm:
              data.VMON_WHM_URL && data.VMON_WHM_TOKEN
                ? { url: data.VMON_WHM_URL, user: data.VMON_WHM_USER, token: data.VMON_WHM_TOKEN }
                : null,
            actions:
              data.VMON_PROXMOX_URL && data.VMON_PROXMOX_ACTION_TOKEN
                ? {
                    url: data.VMON_PROXMOX_URL,
                    token: data.VMON_PROXMOX_ACTION_TOKEN,
                    protectedIds: data.VMON_PROTECTED_IDS ?? [],
                    backupStorage: data.VMON_BACKUP_STORAGE ?? null,
                  }
                : null,
          }
        : null,
    host: data.VMON_HOST,
    port: data.VMON_PORT,
    logLevel: data.VMON_LOG_LEVEL,
    intervalMs: data.VMON_INTERVAL_SECONDS * 1000,
    liveIntervalMs: data.VMON_LIVE_INTERVAL_SECONDS * 1000,
    dbPath: data.VMON_DB_PATH,
    firebaseDir: data.VMON_FIREBASE_DIR ?? null,
  };
}
