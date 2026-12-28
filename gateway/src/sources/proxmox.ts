import { z } from 'zod';
import { getText } from './http.js';
import {
  emptySnapshot,
  SourceError,
  type LiveReading,
  type Snapshot,
  type Source,
} from './source.js';

// Pulse reads Proxmox every 10 seconds at best. This source asks Proxmox itself,
// only for what changes by the second. Field names come from the samples. `cpu`
// is a share from 0 to 1, as Pulse 6.11 reads it too.

const list = <T extends z.ZodType>(row: T) => z.object({ data: z.array(row) });
const Nodes = list(z.object({ node: z.string().min(1), status: z.string() }));
const NodeStatus = z.object({
  data: z.object({
    cpu: z.number(),
    uptime: z.number(),
    memory: z.object({ total: z.number(), available: z.number().optional(), used: z.number() }),
    rootfs: z.object({ total: z.number(), used: z.number() }),
  }),
});
const Guest = z.object({
  vmid: z.number(),
  status: z.string(),
  cpu: z.number().optional(),
  mem: z.number().optional(),
  maxmem: z.number().optional(),
  disk: z.number().optional(),
  maxdisk: z.number().optional(),
  uptime: z.number().optional(),
});
type Guest = z.infer<typeof Guest>;

export const nodeRef = (node: string): string => `node/${node}`;
export const guestRef = (node: string, vmid: number): string => `guest/${node}/${vmid}`;

export function proxmoxSource(
  options: { url: string; token: string },
  now: () => Date = () => new Date(),
): Source {
  return {
    id: 'proxmox',
    demo: false,
    async read(signal): Promise<Snapshot> {
      const get = async <T extends z.ZodType>(schema: T, path: string): Promise<z.infer<T>> => {
        const headers = { authorization: `PVEAPIToken=${options.token}` };
        const text = await getText(`${options.url}/api2/json${path}`, headers, signal);
        const parsed = schema.safeParse(parseJson(text));
        if (!parsed.success) throw new SourceError('Proxmox answered in an unexpected format');
        return parsed.data;
      };

      const nodes = (await get(Nodes, '/nodes')).data;
      if (nodes.length === 0) throw new SourceError('Proxmox listed no servers');
      const online = nodes.filter((node) => node.status === 'online');
      const live = new Map<string, LiveReading>();
      await Promise.all(
        online.map(async ({ node }) => {
          const path = `/nodes/${encodeURIComponent(node)}`;
          const [host, vms, containers] = await Promise.all([
            get(NodeStatus, `${path}/status`),
            get(list(Guest), `${path}/qemu`),
            get(list(Guest), `${path}/lxc`),
          ]);
          const { cpu, uptime, memory, rootfs } = host.data;
          live.set(nodeRef(node), {
            running: true,
            cpuPercent: share(cpu, 1),
            memoryPercent: share(
              memory.available === undefined ? memory.used : memory.total - memory.available,
              memory.total,
            ),
            diskPercent: share(rootfs.used, rootfs.total),
            uptimeSeconds: Math.floor(uptime),
          });
          for (const vm of vms.data) live.set(guestRef(node, vm.vmid), reading(vm, false));
          for (const ct of containers.data) live.set(guestRef(node, ct.vmid), reading(ct, true));
        }),
      );
      return {
        ...emptySnapshot(),
        live,
        measuredAt: now(),
        ...(online.length < nodes.length ? { problem: 'A Proxmox server is offline' } : {}),
      };
    },
  };
}

/**
 * For a virtual machine Proxmox counts the guest's file cache as used memory and
 * does not see its disks. Pulse asks the guest, so those two stay with Pulse.
 */
function reading(guest: Guest, container: boolean): LiveReading {
  const running = guest.status === 'running';
  return {
    running,
    cpuPercent: running ? share(guest.cpu, 1) : null,
    memoryPercent: running && container ? share(guest.mem, guest.maxmem) : null,
    diskPercent: running && container ? share(guest.disk, guest.maxdisk) : null,
    uptimeSeconds: running && guest.uptime ? Math.floor(guest.uptime) : null,
  };
}

function share(part: number | undefined, whole: number | undefined): number | null {
  if (part === undefined || !whole || !Number.isFinite(part / whole)) return null;
  return Math.min(100, Math.max(0, Math.round((part / whole) * 1000) / 10));
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new SourceError('Proxmox did not answer with JSON');
  }
}
