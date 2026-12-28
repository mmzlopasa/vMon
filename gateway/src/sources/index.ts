import type { LiveConfig } from '../config.js';
import { kumaSource } from './kuma.js';
import { mockSource } from './mock.js';
import { proxmoxSource } from './proxmox.js';
import { pulseSource } from './pulse.js';
import type { Source } from './source.js';
import { whmSource } from './whm.js';

export function createSources(live: LiveConfig | null): Source[] {
  if (!live) return [mockSource()];
  return [
    pulseSource(live.pulse),
    kumaSource(live.kuma),
    ...(live.proxmox ? [proxmoxSource(live.proxmox)] : []),
    ...(live.whm ? [whmSource(live.whm)] : []),
  ];
}
