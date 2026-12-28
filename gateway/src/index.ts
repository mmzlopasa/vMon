import { readFile } from 'node:fs/promises';
import { loadConfig } from './config.js';
import { Actions } from './actions.js';
import { Charts } from './charts.js';
import { Control } from './control.js';
import { Devices } from './devices.js';
import { History } from './history.js';
import { KumaAdmin } from './kuma-admin.js';
import { Monitor } from './monitor.js';
import { Notifier } from './notifier.js';
import { loadFirebase, Push } from './push.js';
import { buildServer } from './server.js';
import { createSources } from './sources/index.js';
import { Updates } from './update.js';

const config = loadConfig(process.env);
const manifest = JSON.parse(
  await readFile(new URL('../package.json', import.meta.url), 'utf8'),
) as { version: string };

const sources = createSources(config.live);
const history = new History(config.dbPath);
const devices = new Devices(config.dbPath);
const push = new Push({
  dbPath: config.dbPath,
  devices,
  firebase: config.firebaseDir ? loadFirebase(config.firebaseDir) : null,
  onError: (message) => app.log.warn(message),
});
const notifier = new Notifier(push, (message) => push.send(message));
const control = new Control(config.dbPath);
const { live } = config;
const actions = live?.actions ? new Actions(live.actions) : null;
const charts = live ? new Charts(live.pulse) : null;
const kumaAdmin = live?.kumaAdmin ? new KumaAdmin(live.kumaAdmin) : null;
const monitor: Monitor = new Monitor({
  sources,
  history,
  intervalMs: config.intervalMs,
  liveIntervalMs: config.liveIntervalMs,
  decorate: (state) =>
    control.apply({
      ...state,
      outage: notifier.outage,
      features: { charts: charts !== null, monitors: kumaAdmin !== null },
      machines: state.machines.map((machine) => ({
        ...machine,
        actions: actions?.available(machine, monitor.refOf(machine.id)) ?? [],
      })),
    }),
  onState: (state) => notifier.update(state),
  onError: (error) => app.log.error(error, 'check failed'),
});
const app = buildServer({
  monitor,
  history,
  devices,
  push,
  control,
  notifier,
  updates: new Updates(),
  actions,
  charts,
  kumaAdmin,
  version: manifest.version,
  logLevel: config.logLevel,
});
app.addHook('onClose', () => {
  monitor.stop();
  history.close();
  devices.close();
  push.close();
  control.close();
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close());
}

push.start();
await monitor.start();
await app.listen({ host: config.host, port: config.port });
