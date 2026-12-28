import type { Site, Status } from '../model.js';
import { getText } from './http.js';
import { emptySnapshot, SourceError, type Snapshot, type Source } from './source.js';

const CERTIFICATE_WARNING_DAYS = 14;

// From the help text of monitor_status in Uptime Kuma.
const STATUSES: Record<string, Status> = {
  '0': 'critical',
  '1': 'ok',
  '2': 'warning', // pending: a check failed and Kuma is trying again
  '3': 'off', // maintenance
};

export function kumaSource(options: { url: string; key: string }): Source {
  const auth = Buffer.from(`:${options.key}`).toString('base64');
  return {
    id: 'kuma',
    demo: false,
    async read(signal) {
      const headers = { authorization: `Basic ${auth}` };
      return parseKuma(await getText(`${options.url}/metrics`, headers, signal));
    },
  };
}

export function parseKuma(text: string): Snapshot {
  const sites = new Map<string, Site>();
  const response = new Map<string, number>();
  const certificate = new Map<string, number>();

  for (const line of text.split('\n')) {
    const sample = parseSample(line);
    if (!sample) continue;
    const { name, labels, value } = sample;
    const id = labels.get('monitor_id');
    if (!id) continue;

    if (name === 'monitor_status') {
      // A group only repeats the state of the monitors inside it.
      if (labels.get('monitor_type') === 'group') continue;
      sites.set(id, {
        id,
        name: labels.get('monitor_name') || `Monitor ${id}`,
        status: STATUSES[value] ?? 'unknown',
        responseMs: null,
        certificateDaysLeft: null,
        mutedUntil: null,
      });
    } else if (name === 'monitor_response_time') {
      response.set(id, Number(value));
    } else if (name === 'monitor_cert_days_remaining') {
      certificate.set(id, Number(value));
    }
  }

  // An empty page proves nothing about the sites.
  if (sites.size === 0) throw new SourceError('Uptime Kuma listed no monitors');

  for (const site of sites.values()) {
    const ms = response.get(site.id);
    const days = certificate.get(site.id);
    // Kuma writes -1 when a check has no response time.
    if (ms !== undefined && Number.isFinite(ms) && ms >= 0) site.responseMs = ms;
    if (days !== undefined && Number.isFinite(days)) {
      site.certificateDaysLeft = Math.floor(days);
      if (site.status === 'ok' && days < CERTIFICATE_WARNING_DAYS) site.status = 'warning';
    }
  }
  return { ...emptySnapshot(), sites: [...sites.values()] };
}

interface Sample {
  name: string;
  labels: Map<string, string>;
  value: string;
}

/** Reads one line of the Prometheus text format. */
function parseSample(line: string): Sample | null {
  const match = /^([A-Za-z_:][\w:]*)\{((?:[^"}]|"(?:[^"\\]|\\.)*")*)\}\s+(\S+)/.exec(line);
  if (!match) return null;
  const labels = new Map<string, string>();
  for (const [, key, raw] of (match[2] ?? '').matchAll(/(\w+)="((?:[^"\\]|\\.)*)"/g)) {
    const value = (raw ?? '').replace(/\\(.)/g, (_all, c: string) => (c === 'n' ? '\n' : c));
    labels.set(key ?? '', value);
  }
  return { name: match[1] ?? '', labels, value: match[3] ?? '' };
}
