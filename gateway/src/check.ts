import { Actions, type ActionOptions } from './actions.js';
import { loadConfig } from './config.js';
import { KumaAdmin } from './kuma-admin.js';
import { problems, report } from './report.js';
import { createSources } from './sources/index.js';
import { SourceError } from './sources/source.js';
import { buildState, readSources } from './state.js';

// Reads the real sources once and prints what the app would show. It opens no
// port and stores nothing.
const { live } = loadConfig(process.env);
const readings = await readSources(createSources(live));
const state = buildState(readings, new Date());
console.log(report(state));
const parts: [string, (() => Promise<string>) | null | undefined][] = [
  ['monitor management', live?.kumaAdmin && manageMonitors(live.kumaAdmin)],
  ['machine actions', live?.actions && machineActions(live.actions)],
];
for (const [name, attempt] of parts) {
  const result = attempt
    ? await attempt().catch((error: unknown) =>
        error instanceof SourceError ? `failed, ${error.message}` : 'failed',
      )
    : 'not set up';
  console.log(`${name}: ${result}`);
}
// Names stay out of the summary, because the summary gets shared.
if (process.argv.includes('--names')) console.log(`\n${problems(state)}`);
process.exitCode = state.sources.every((source) => source.status === 'ok') ? 0 : 1;

function manageMonitors(options: ConstructorParameters<typeof KumaAdmin>[0]) {
  return async () => `ok, ${(await new KumaAdmin(options).list()).length} monitors`;
}

function machineActions(options: ActionOptions) {
  return async () => {
    const missing = await new Actions(options).missingRights();
    return missing.length === 0 ? 'ok' : `the token has no ${missing.join(' and no ')}`;
  };
}
