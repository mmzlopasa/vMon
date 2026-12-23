import { readFile } from 'node:fs/promises';
import { loadConfig } from './config.js';
import { Devices } from './devices.js';
import { History } from './history.js';
import { Monitor } from './monitor.js';
import { buildServer } from './server.js';
import { createSources } from './sources/index.js';

const config = loadConfig(process.env);
const manifest = JSON.parse(
  await readFile(new URL('../package.json', import.meta.url), 'utf8'),
) as { version: string };

const sources = createSources(config.live);
const history = new History(config.dbPath);
const devices = new Devices(config.dbPath);
const monitor = new Monitor({
  sources,
  history,
  intervalMs: config.intervalMs,
  liveIntervalMs: config.liveIntervalMs,
  onError: (error) => app.log.error(error, 'check failed'),
});
const app = buildServer({
  monitor,
  history,
  devices,
  version: manifest.version,
  logLevel: config.logLevel,
});
app.addHook('onClose', () => {
  monitor.stop();
  history.close();
  devices.close();
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close());
}

await monitor.start();
await app.listen({ host: config.host, port: config.port });
