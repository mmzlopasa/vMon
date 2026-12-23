import { z } from 'zod';

const PairingConfig = z
  .object({
    VMON_PUBLIC_URL: z
      .url({ protocol: /^https$/, error: 'must be an https address' })
      .transform((value) => value.replace(/\/+$/, '')),
    VMON_ACCESS_CLIENT_ID: z.string().min(1).optional(),
    VMON_ACCESS_CLIENT_SECRET: z.string().min(1).optional(),
  })
  .refine((env) => !env.VMON_ACCESS_CLIENT_ID === !env.VMON_ACCESS_CLIENT_SECRET, {
    path: ['VMON_ACCESS_CLIENT_ID'],
    error: 'needs VMON_ACCESS_CLIENT_SECRET too, or leave both out',
  });

/** What the QR code holds. The app reads the same keys. */
export function pairingText(env: NodeJS.ProcessEnv, code: string): string {
  const filled = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));
  const parsed = PairingConfig.safeParse(filled);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    throw new Error(`Cannot pair: ${problems.join('; ')}`);
  }
  const query = new URLSearchParams({ url: parsed.data.VMON_PUBLIC_URL, code });
  if (parsed.data.VMON_ACCESS_CLIENT_ID && parsed.data.VMON_ACCESS_CLIENT_SECRET) {
    query.set('id', parsed.data.VMON_ACCESS_CLIENT_ID);
    query.set('secret', parsed.data.VMON_ACCESS_CLIENT_SECRET);
  }
  return `vmon://pair?${query}`;
}
