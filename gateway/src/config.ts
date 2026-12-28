import { z } from 'zod';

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

const Live = z.object({
  VMON_PULSE_URL: Url,
  VMON_PULSE_TOKEN: z.string().min(1),
  VMON_KUMA_URL: Url,
  VMON_KUMA_KEY: z.string().min(1),
  VMON_PROXMOX_URL: Url.optional(),
  /** user@realm!name=secret, with read only rights. */
  VMON_PROXMOX_TOKEN: z
    .string()
    .regex(/^[^=\s]+![^=\s]+=\S+$/, 'must look like user@realm!name=secret')
    .optional(),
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
