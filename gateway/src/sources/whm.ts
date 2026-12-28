import { z } from 'zod';
import type { Alert, Hosting } from '../model.js';
import { getText } from './http.js';
import { emptySnapshot, SourceError, type Snapshot, type Source } from './source.js';

// Read only. Fields as in the documentation of cPanel:
// https://api.docs.cpanel.net/openapi/whm/operation/servicestatus/
// https://api.docs.cpanel.net/openapi/whm/operation/listaccts/

const Flag = z.union([z.number(), z.string()]).transform((value) => Number(value) === 1);
const Services = z.object({
  data: z.object({
    service: z.array(
      z.object({
        name: z.string().min(1),
        enabled: Flag,
        installed: Flag,
        monitored: Flag,
        running: Flag,
      }),
    ),
  }),
});
const Accounts = z.object({
  data: z.object({ acct: z.array(z.object({ user: z.string(), suspended: Flag })) }),
});

export function whmSource(
  options: { url: string; user: string; token: string },
  now: () => Date = () => new Date(),
): Source {
  // WHM does not say since when a service is down.
  const downSince = new Map<string, string>();
  return {
    id: 'hosting',
    demo: false,
    minIntervalMs: 60_000,
    async read(signal): Promise<Snapshot> {
      const get = async <T extends z.ZodType>(call: string, schema: T): Promise<z.infer<T>> => {
        const headers = { authorization: `whm ${options.user}:${options.token}` };
        const url = `${options.url}/json-api/${call}?api.version=1`;
        const text = await getText(url, headers, signal);
        try {
          return schema.parse(JSON.parse(text));
        } catch {
          throw new SourceError(`WHM answered in an unexpected format (${call})`);
        }
      };
      const [services, accounts] = await Promise.all([
        get('servicestatus', Services),
        get('listaccts', Accounts),
      ]);
      // The owner of WHM decides there which services matter.
      const enabled = services.data.service.filter(
        (service) => service.enabled && service.installed && service.monitored,
      );
      if (enabled.length === 0) throw new SourceError('WHM listed no services');

      const down = enabled.filter((service) => !service.running).map((service) => service.name);
      for (const name of downSince.keys()) if (!down.includes(name)) downSince.delete(name);
      for (const name of down) {
        if (!downSince.has(name)) downSince.set(name, now().toISOString());
      }
      const hosting: Hosting = {
        services: enabled
          .map(({ name, running }) => ({
            name,
            status: running ? ('ok' as const) : ('critical' as const),
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        accounts: accounts.data.acct.length,
        suspended: accounts.data.acct.filter((account) => account.suspended).length,
      };
      const alerts = down.map((name): Alert => ({
        id: `hosting:${name}`,
        severity: 'critical',
        title: `${name} is not running on the hosting server`,
        detail: null,
        startedAt: downSince.get(name) ?? now().toISOString(),
        acknowledged: false,
        category: 'resource',
      }));
      return { ...emptySnapshot(), hosting, alerts };
    },
  };
}
