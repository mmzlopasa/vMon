import { loadConfig } from './config.js';
import { report } from './report.js';
import { createSources } from './sources/index.js';
import { buildState, readSources } from './state.js';

// Reads the real sources once and prints what the app would show. It opens no
// port and stores nothing, so it is safe to run before device pairing exists.
const readings = await readSources(createSources(loadConfig(process.env).live));
const state = buildState(readings, new Date());
console.log(report(state));
process.exitCode = state.sources.every((source) => source.status === 'ok') ? 0 : 1;
