import { readFile } from 'node:fs/promises';
import { loadConfig } from './config.js';
import { buildServer } from './server.js';
import { mockSource } from './sources/mock.js';

const config = loadConfig(process.env);
const manifest = JSON.parse(
  await readFile(new URL('../package.json', import.meta.url), 'utf8'),
) as { version: string };

const app = buildServer({
  sources: [mockSource()],
  version: manifest.version,
  logLevel: config.logLevel,
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close());
}

await app.listen({ host: config.host, port: config.port });
