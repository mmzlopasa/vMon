import { readFile } from 'node:fs/promises';
import { loadConfig } from './config.js';
import { Devices } from './devices.js';
import { History } from './history.js';
import { Monitor } from './monitor.js';
import { Notifier } from './notifier.js';
import { loadFirebase, Push } from './push.js';
import { buildServer } from './server.js';
import { createSources } from './sources/index.js';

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
const monitor = new Monitor({
  sources,
  history,
  intervalMs: config.intervalMs,
  liveIntervalMs: config.liveIntervalMs,
  onState: (state) => notifier.update(state),
  onError: (error) => app.log.error(error, 'check failed'),
});
const app = buildServer({
  monitor,
  history,
  devices,
  push,
  version: manifest.version,
  logLevel: config.logLevel,
});
app.addHook('onClose', () => {
  monitor.stop();
  history.close();
  devices.close();
  push.close();
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close());
}

push.start();
await monitor.start();
await app.listen({ host: config.host, port: config.port });
