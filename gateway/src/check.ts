import { loadConfig } from './config.js';
import { problems, report } from './report.js';
import { createSources } from './sources/index.js';
import { buildState, readSources } from './state.js';

// Reads the real sources once and prints what the app would show. It opens no
// port and stores nothing.
const readings = await readSources(createSources(loadConfig(process.env).live));
const state = buildState(readings, new Date());
console.log(report(state));
// Names stay out of the summary, because the summary gets shared.
if (process.argv.includes('--names')) console.log(`\n${problems(state)}`);
process.exitCode = state.sources.every((source) => source.status === 'ok') ? 0 : 1;
