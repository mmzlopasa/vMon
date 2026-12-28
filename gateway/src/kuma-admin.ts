import { io, type Socket } from 'socket.io-client';
import { z } from 'zod';
import { SourceError } from './sources/source.js';

// Uptime Kuma has no public API for its monitors, only the socket that its own
// page uses. The events and fields were taken from the 2.5 source, and CI runs
// this against a real Uptime Kuma.

const TIMEOUT = 15_000;

export const MonitorInput = z
  .object({
    name: z.string().trim().min(1).max(150),
    type: z.enum(['http', 'ping', 'port']),
    /** An address for http, otherwise a host name. */
    target: z.string().trim().min(1).max(1000),
    port: z.number().int().min(1).max(65_535).nullish(),
    intervalSeconds: z.number().int().min(20).max(86_400),
  })
  .refine((input) => input.type !== 'port' || !!input.port, { path: ['port'], error: 'needed' })
  .refine((input) => input.type !== 'http' || /^https?:\/\/[^/\s]+/.test(input.target), {
    path: ['target'],
    error: 'must be an http or https address',
  })
  .refine((input) => input.type === 'http' || /^[A-Za-z0-9.:_-]+$/.test(input.target), {
    path: ['target'],
    error: 'must be a host name',
  });
export type MonitorInput = z.infer<typeof MonitorInput>;

const Raw = z.looseObject({
  id: z.number().int(),
  name: z.string(),
  type: z.string(),
  url: z.string().nullish(),
  hostname: z.string().nullish(),
  port: z.number().nullish(),
  interval: z.number(),
  active: z.boolean(),
});
type Raw = z.infer<typeof Raw>;
const Reply = z.looseObject({
  ok: z.boolean().optional(),
  msg: z.string().optional(),
  tokenRequired: z.boolean().optional(),
  monitorID: z.number().optional(),
});
type Reply = z.infer<typeof Reply>;

export interface MonitorInfo {
  id: string;
  name: string;
  type: string;
  target: string;
  port: number | null;
  intervalSeconds: number;
  active: boolean;
  /** Other types keep settings that this app does not know. They can be paused. */
  editable: boolean;
}

/** Uptime Kuma insists on these for every new monitor. */
const DEFAULTS = {
  parent: null,
  method: 'GET',
  retryInterval: 20,
  resendInterval: 0,
  maxretries: 2,
  notificationIDList: {},
  ignoreTls: false,
  upsideDown: false,
  expiryNotification: false,
  maxredirects: 10,
  accepted_statuscodes: ['200-299'],
  dns_resolve_type: 'A',
  dns_resolve_server: '',
  docker_container: '',
  docker_host: null,
  proxyId: null,
  authMethod: null,
  httpBodyEncoding: 'json',
  kafkaProducerBrokers: [],
  kafkaProducerSaslOptions: { mechanism: 'None' },
  rabbitmqNodes: [],
  conditions: [],
};

export class KumaAdmin {
  readonly #options: { url: string; user: string; password: string };

  constructor(options: { url: string; user: string; password: string }) {
    this.#options = options;
  }

  list(): Promise<MonitorInfo[]> {
    return this.#session((_socket, monitors) => Promise.resolve([...monitors.values()].map(info)));
  }

  add(input: MonitorInput): Promise<string> {
    return this.#session(async (socket) => {
      const reply = await call(socket, 'add', { ...DEFAULTS, ...fields(input) });
      return String(reply.monitorID);
    });
  }

  edit(id: string, input: MonitorInput): Promise<void> {
    return this.#session(async (socket, monitors) => {
      const current = find(monitors, id);
      if (!info(current).editable) {
        throw new SourceError('This kind of monitor can only be edited in Uptime Kuma');
      }
      // Everything the app does not show stays as it was.
      await call(socket, 'editMonitor', {
        ...current,
        ...fields(input),
        type: current.type,
      });
    });
  }

  change(id: string, what: 'pause' | 'resume' | 'delete'): Promise<void> {
    return this.#session(async (socket, monitors) => {
      const event = { pause: 'pauseMonitor', resume: 'resumeMonitor', delete: 'deleteMonitor' };
      await call(socket, event[what], find(monitors, id).id);
    });
  }

  /** Signs in for one errand and leaves again. */
  async #session<T>(work: (socket: Socket, monitors: Map<string, Raw>) => Promise<T>): Promise<T> {
    const socket = io(this.#options.url, {
      transports: ['websocket'],
      reconnection: false,
      timeout: TIMEOUT,
      forceNew: true,
    });
    try {
      const list = new Promise<unknown>((resolve, reject) => {
        socket.once('monitorList', resolve);
        setTimeout(() => {
          reject(new SourceError('Uptime Kuma did not send its monitors'));
        }, 2 * TIMEOUT).unref();
      });
      list.catch(() => undefined);
      const mustSignIn = await new Promise<boolean>((resolve, reject) => {
        // Being connected is not enough. Uptime Kuma ignores whatever comes before
        // it has said this.
        socket.once('loginRequired', () => {
          resolve(true);
        });
        socket.once('autoLogin', () => {
          resolve(false);
        });
        socket.once('connect_error', () => {
          reject(new SourceError('Could not connect to Uptime Kuma'));
        });
        setTimeout(() => {
          reject(new SourceError('Uptime Kuma did not answer in time'));
        }, TIMEOUT).unref();
      });
      const { user, password } = this.#options;
      if (mustSignIn) await call(socket, 'login', { username: user, password, token: '' });
      const parsed = z.record(z.string(), Raw).safeParse(await list);
      if (!parsed.success) {
        throw new SourceError('Uptime Kuma answered in an unexpected format');
      }
      return await work(socket, new Map(Object.entries(parsed.data)));
    } finally {
      socket.disconnect();
    }
  }
}

async function call(socket: Socket, event: string, argument: unknown): Promise<Reply> {
  let answer: unknown;
  try {
    answer = await socket.timeout(TIMEOUT).emitWithAck(event, argument);
  } catch {
    throw new SourceError('Uptime Kuma did not answer in time');
  }
  const reply = Reply.safeParse(answer);
  if (!reply.success) throw new SourceError('Uptime Kuma answered in an unexpected format');
  if (reply.data.tokenRequired) {
    throw new SourceError('This Uptime Kuma user has two-factor sign-in, which vMon cannot use');
  }
  if (!reply.data.ok) {
    if (event === 'login') throw new SourceError('Uptime Kuma refused the user or password');
    throw new SourceError(`Uptime Kuma refused: ${reply.data.msg?.slice(0, 200) ?? 'no reason'}`);
  }
  return reply.data;
}

function fields(input: MonitorInput): Record<string, unknown> {
  const http = input.type === 'http';
  return {
    type: input.type,
    name: input.name,
    url: http ? input.target : 'https://',
    hostname: http ? null : input.target,
    port: input.type === 'port' ? input.port : null,
    interval: input.intervalSeconds,
    timeout: Math.floor(input.intervalSeconds * 0.8),
  };
}

function info(raw: Raw): MonitorInfo {
  const http = raw.type === 'http' || raw.type === 'keyword';
  return {
    id: String(raw.id),
    name: raw.name,
    type: raw.type,
    target: (http ? raw.url : raw.hostname) ?? '',
    port: raw.port ?? null,
    intervalSeconds: raw.interval,
    active: raw.active,
    editable: ['http', 'ping', 'port'].includes(raw.type),
  };
}

function find(monitors: Map<string, Raw>, id: string): Raw {
  const monitor = monitors.get(id);
  if (!monitor) throw new SourceError('Uptime Kuma has no such monitor');
  return monitor;
}
