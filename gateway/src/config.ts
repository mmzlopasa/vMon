import { z } from 'zod';

const Env = z.object({
  VMON_MODE: z.literal('mock', { error: 'only "mock" is supported until phase 1' }),
  VMON_HOST: z.string().min(1).default('127.0.0.1'),
  VMON_PORT: z.coerce.number().int().min(1).max(65_535).default(8080),
  VMON_LOG_LEVEL: z.enum(['silent', 'error', 'warn', 'info', 'debug']).default('info'),
});

export interface Config {
  mode: 'mock';
  host: string;
  port: number;
  logLevel: z.infer<typeof Env>['VMON_LOG_LEVEL'];
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    // Names and reasons only. Values may be secrets.
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration: ${problems.join('; ')}`);
  }
  return {
    mode: parsed.data.VMON_MODE,
    host: parsed.data.VMON_HOST,
    port: parsed.data.VMON_PORT,
    logLevel: parsed.data.VMON_LOG_LEVEL,
  };
}
