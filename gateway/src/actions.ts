import { z } from 'zod';
import type { Action, Machine } from './model.js';
import { getText, postForm } from './sources/http.js';
import { SourceError } from './sources/source.js';

const Task = z.object({ data: z.string().min(1) });
const Permissions = z.object({
  data: z.record(z.string(), z.record(z.string(), z.unknown())),
});
const TaskStatus = z.object({
  data: z.object({ status: z.string(), exitstatus: z.string().nullish() }),
});

export interface ActionOptions {
  url: string;
  token: string;
  /** Numbers of machines that must never be touched. */
  protectedIds: readonly number[];
  /** Where backups go. Without it there is no backup button. */
  backupStorage: string | null;
}

/**
 * Starts, shuts down, reboots and backs up guests. A host cannot be expressed
 * here at all, and neither can a forced stop or a delete.
 */
export class Actions {
  readonly #options: ActionOptions;

  constructor(options: ActionOptions) {
    this.#options = options;
  }

  available(machine: Machine, ref: string | undefined): Action[] {
    const guest = parseRef(ref);
    if (!guest || machine.kind === 'host' || machine.status === 'unknown') return [];
    if (this.#options.protectedIds.includes(guest.vmid)) return [];
    const backup: Action[] = this.#options.backupStorage ? ['backup'] : [];
    return machine.status === 'off' ? ['start', ...backup] : ['shutdown', 'reboot', ...backup];
  }

  /** Returns the id of the task that Proxmox started. */
  async run(action: Action, machine: Machine, ref: string | undefined): Promise<string> {
    const guest = parseRef(ref);
    if (!guest || !this.available(machine, ref).includes(action)) {
      throw new SourceError('This is not allowed');
    }
    const node = `/nodes/${encodeURIComponent(guest.node)}`;
    const type = machine.kind === 'container' ? 'lxc' : 'qemu';
    const text =
      action === 'backup'
        ? await this.#post(`${node}/vzdump`, {
            vmid: String(guest.vmid),
            storage: this.#options.backupStorage ?? '',
            mode: 'snapshot',
            compress: 'zstd',
          })
        : await this.#post(`${node}/${type}/${guest.vmid}/status/${action}`, {});
    return `${guest.node} ${decode(Task, text).data}`;
  }

  /** Null while the task is running, then its result in the words of Proxmox. */
  async result(task: string): Promise<string | null> {
    const [node = '', upid = ''] = task.split(' ');
    const path = `/nodes/${encodeURIComponent(node)}/tasks/${encodeURIComponent(upid)}/status`;
    const text = await getText(
      `${this.#options.url}/api2/json${path}`,
      this.#headers(),
      AbortSignal.timeout(15_000),
    );
    const { status, exitstatus } = decode(TaskStatus, text).data;
    return status === 'stopped' ? (exitstatus ?? 'unknown') : null;
  }

  /** What the token cannot do, asked without doing anything. */
  async missingRights(): Promise<string[]> {
    const text = await getText(
      `${this.#options.url}/api2/json/access/permissions`,
      this.#headers(),
      AbortSignal.timeout(15_000),
    );
    const paths = Object.values(decode(Permissions, text).data);
    const needed = ['VM.PowerMgmt'];
    if (this.#options.backupStorage) needed.push('VM.Backup', 'Datastore.AllocateSpace');
    return needed.filter((right) => !paths.some((rights) => right in rights));
  }

  #post(path: string, form: Record<string, string>): Promise<string> {
    const url = `${this.#options.url}/api2/json${path}`;
    return postForm(url, this.#headers(), form, AbortSignal.timeout(20_000));
  }

  #headers(): Record<string, string> {
    return { authorization: `PVEAPIToken=${this.#options.token}` };
  }
}

function parseRef(ref: string | undefined): { node: string; vmid: number } | null {
  const match = /^guest\/([^/]+)\/(\d+)$/.exec(ref ?? '');
  return match ? { node: match[1] ?? '', vmid: Number(match[2]) } : null;
}

function decode<T extends z.ZodType>(schema: T, text: string): z.infer<T> {
  try {
    return schema.parse(JSON.parse(text));
  } catch {
    throw new SourceError('Proxmox answered in an unexpected format');
  }
}
