import type { LiveConfig } from '../config.js';
import { kumaSource } from './kuma.js';
import { mockSource } from './mock.js';
import { pulseSource } from './pulse.js';
import type { Source } from './source.js';

export function createSources(live: LiveConfig | null): Source[] {
  return live ? [pulseSource(live.pulse), kumaSource(live.kuma)] : [mockSource()];
}
