import type { State } from './model.js';

/** A summary with counts only, so it can be shared without naming anything. */
export function report(state: State): string {
  const tally = (items: readonly { status: string }[]) => {
    const counts = new Map<string, number>();
    for (const { status } of items) counts.set(status, (counts.get(status) ?? 0) + 1);
    const parts = [...counts].map(([status, count]) => `${count} ${status}`);
    return `${items.length}${parts.length > 0 ? ` (${parts.join(', ')})` : ''}`;
  };
  const kind = (name: string) => state.machines.filter((machine) => machine.kind === name);
  const missing = (key: 'cpuPercent' | 'memoryPercent' | 'diskPercent') =>
    state.machines.filter((m) => m.status !== 'off' && m[key] === null).length;

  return [
    ...state.sources.map((s) => `source ${s.id}: ${s.status}${s.message ? `, ${s.message}` : ''}`),
    `overall: ${state.overall}`,
    `hosts: ${tally(kind('host'))}`,
    `vms: ${tally(kind('vm'))}`,
    `containers: ${tally(kind('container'))}`,
    `storages: ${tally(state.storages)}`,
    `sites: ${tally(state.sites)}`,
    `alerts: ${tally(state.alerts.map((a) => ({ status: a.severity })))}, ${
      state.alerts.filter((a) => a.acknowledged).length
    } acknowledged`,
    `machines without a reading: cpu ${missing('cpuPercent')}, memory ${missing('memoryPercent')}, disk ${missing('diskPercent')}`,
  ].join('\n');
}
