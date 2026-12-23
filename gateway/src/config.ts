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
});

const Live = z.object({
  VMON_PULSE_URL: Url,
  VMON_PULSE_TOKEN: z.string().min(1),
  VMON_KUMA_URL: Url,
  VMON_KUMA_KEY: z.string().min(1),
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
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const parsed = Env.safeParse(env);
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
          }
        : null,
    host: data.VMON_HOST,
    port: data.VMON_PORT,
    logLevel: data.VMON_LOG_LEVEL,
    intervalMs: data.VMON_INTERVAL_SECONDS * 1000,
    liveIntervalMs: data.VMON_LIVE_INTERVAL_SECONDS * 1000,
    dbPath: data.VMON_DB_PATH,
  };
}
