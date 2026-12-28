import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Actions } from './actions.js';
import { Range, type Charts } from './charts.js';
import type { Control } from './control.js';
import type { Devices } from './devices.js';
import type { History } from './history.js';
import { MonitorInput, type KumaAdmin } from './kuma-admin.js';
import { Action, HistoryPage, State } from './model.js';
import type { Monitor } from './monitor.js';
import type { Notifier } from './notifier.js';
import type { Push } from './push.js';
import { SourceError } from './sources/source.js';
import type { Updates } from './update.js';

const MAX_UNSENT_BYTES = 1_000_000;
/** An unchanged state is repeated this often, as proof that the line is alive. */
const HEARTBEAT_MS = 5_000;

const EventsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  before: z.coerce.number().int().positive().optional(),
});
const Signature = z.string().min(1).max(200);
const PairBody = z.object({
  code: z.string().min(1).max(100),
  name: z.string().trim().min(1).max(60),
  publicKey: z.string().min(1).max(200),
  signature: Signature,
});
const SignInBody = z.object({
  deviceId: z.uuid(),
  challenge: z.string().min(1).max(100),
  signature: Signature,
});

const PushBody = z.object({
  token: z.string().min(1).max(1000),
  /** 32 bytes in base64. */
  key: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
});

const AckBody = z.object({ id: z.string().min(1).max(500) });
const MuteBody = z.object({
  key: z.string().regex(/^(all|site:.{1,100})$/),
  minutes: z
    .number()
    .int()
    .min(0)
    .max(7 * 24 * 60),
});
const ChartQuery = z.object({ machine: z.string().min(1).max(500), range: Range });
const ActionBody = z.object({
  machineId: z.string().min(1).max(500),
  action: Action,
  challenge: z.string().min(1).max(100),
  signature: Signature,
});
const TASK_POLL_MS = 5_000;
const TASK_LIMIT_MS = 12 * 60 * 60_000;

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Reachable without a paired device. Everything else is closed. */
    public?: boolean;
  }
  interface FastifyRequest {
    deviceId: string;
  }
}

export interface ServerOptions {
  monitor: Monitor;
  history: History;
  devices: Devices;
  push: Push;
  control: Control;
  notifier: Notifier;
  updates: Updates;
  /** Null when that part is not set up. */
  actions: Actions | null;
  charts: Charts | null;
  kumaAdmin: KumaAdmin | null;
  version: string;
  logLevel?: string;
}

export function buildServer(options: ServerOptions): FastifyInstance {
  const { monitor, history, devices, push, version, logLevel } = options;
  const { control, notifier, updates, actions, charts, kumaAdmin } = options;
  const app = Fastify({
    bodyLimit: 4096,
    logger:
      logLevel && logLevel !== 'silent'
        ? { level: logLevel, redact: ['req.headers.authorization', 'req.headers.cookie'] }
        : false,
  });

  app.decorateRequest('deviceId', '');
  // Closed by default: a new route is protected unless it says otherwise, and
  // unknown addresses answer the same as protected ones.
  app.addHook('onRequest', async (request, reply) => {
    if (request.routeOptions.config?.public) return;
    const deviceId = devices.authenticate(bearer(request));
    if (!deviceId) return reply.code(401).send({ error: 'unauthorized' });
    request.deviceId = deviceId;
  });
  app.addHook('onSend', async (_request, reply) => {
    reply.header('cache-control', 'no-store');
    reply.header('x-content-type-options', 'nosniff');
  });

  // A refused WebSocket request leaves its connection open, so it is closed here.
  app.addHook('onResponse', async (request, reply) => {
    if (request.headers.upgrade && reply.statusCode !== 101) request.raw.socket.destroySoon();
  });

  const open = { config: { public: true } };
  app.get('/healthz', open, () => ({ status: 'ok', version }));

  app.post('/api/v1/pair', open, (request, reply) => {
    const body = PairBody.safeParse(request.body);
    const deviceId = body.success ? devices.pair(body.data) : null;
    return deviceId ? { deviceId } : reply.code(403).send({ error: 'pairing_failed' });
  });
  app.post('/api/v1/session/challenge', open, () => ({ challenge: devices.createChallenge() }));
  app.post('/api/v1/session', open, (request, reply) => {
    const body = SignInBody.safeParse(request.body);
    const result = body.success ? devices.signIn(body.data) : 'invalid';
    if (result === 'refused') return reply.code(403).send({ error: 'device_refused' });
    if (result === 'invalid') return reply.code(400).send({ error: 'sign_in_failed' });
    return result;
  });

  app.get('/api/v1/state', () => State.parse(monitor.current()));
  app.get('/api/v1/events', (request, reply) => {
    const query = EventsQuery.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: 'Invalid limit or before' });
    const { limit, before } = query.data;
    const rows = history.events(limit + 1, before);
    const events = rows.slice(0, limit);
    const nextBefore = rows.length > limit ? (events.at(-1)?.id ?? null) : null;
    return HistoryPage.parse({ events, nextBefore });
  });

  app.get('/api/v1/push', () => ({ firebase: push.app }));
  app.post('/api/v1/push', (request, reply) => {
    const body = PushBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid push registration' });
    devices.setPush(request.deviceId, body.data.token, body.data.key);
    return { registered: true };
  });
  app.post('/api/v1/push/test', (request) => {
    push.send(
      {
        key: 'test',
        level: 'critical',
        title: 'Test notification',
        body: 'Notifications from your gateway reach this phone.',
        since: new Date().toISOString(),
        silent: false,
      },
      request.deviceId,
    );
    return { sent: true };
  });

  app.get('/api/v1/update', async () => ({ update: await updates.latest() }));

  app.post('/api/v1/alerts/acknowledge', (request, reply) => {
    const body = AckBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid alert' });
    if (body.data.id === 'outage') notifier.acknowledgeOutage();
    else control.acknowledge(body.data.id);
    monitor.refresh();
    return { done: true };
  });

  app.post('/api/v1/mute', (request, reply) => {
    const body = MuteBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid mute' });
    control.mute(body.data.key, body.data.minutes);
    monitor.refresh();
    return { done: true };
  });

  app.get('/api/v1/charts', async (request, reply) => {
    const query = ChartQuery.safeParse(request.query);
    const ref = query.success ? monitor.chartOf(query.data.machine) : undefined;
    if (!query.success || !charts || !ref) return reply.code(404).send({ error: 'no_chart' });
    return charts.read(ref, query.data.range);
  });

  app.post('/api/v1/actions', async (request, reply) => {
    const body = ActionBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid action' });
    const { machineId, action, challenge, signature } = body.data;
    const deed = `${action}\n${machineId}`;
    if (!devices.confirm({ deviceId: request.deviceId, challenge, deed, signature })) {
      return reply
        .code(403)
        .send({ error: 'not_confirmed', message: 'The confirmation is too old. Try again.' });
    }
    const machine = monitor.current().machines.find((entry) => entry.id === machineId);
    if (!actions || !machine?.actions.includes(action)) {
      return reply
        .code(403)
        .send({ error: 'not_allowed', message: 'This is not possible for this machine now.' });
    }
    const entry = { itemId: machineId, name: machine.name, by: devices.nameOf(request.deviceId) };
    const task = await actions.run(action, machine, monitor.refOf(machineId));
    history.note({ ...entry, what: `${action} requested` });
    void follow(actions, task, (result) => {
      history.note({ ...entry, what: result === 'OK' ? `${action} done` : `${action} failed` });
      if (result === 'OK' && action !== 'backup') return;
      push.send({
        key: `action:${machineId}`,
        level: result === 'OK' ? 'resolved' : 'warning',
        title: `${machine.name}: ${action} ${result === 'OK' ? 'done' : 'failed'}`,
        body: result === 'OK' ? '' : result.slice(0, 300),
        since: new Date().toISOString(),
        silent: false,
      });
    }).catch((error: unknown) => app.log.warn(error, 'task could not be followed'));
    return { started: true };
  });

  app.get('/api/v1/monitors', async (_request, reply) =>
    kumaAdmin ? { monitors: await kumaAdmin.list() } : notSetUp(reply),
  );
  app.post('/api/v1/monitors', async (request, reply) => {
    if (!kumaAdmin) return notSetUp(reply);
    const body = MonitorInput.safeParse(request.body);
    if (!body.success) return reply.code(400).send(inputError(body.error));
    const id = await kumaAdmin.add(body.data);
    noteMonitor(request, id, body.data.name, 'monitor added');
    return { id };
  });
  app.post<{ Params: { id: string } }>('/api/v1/monitors/:id', async (request, reply) => {
    if (!kumaAdmin) return notSetUp(reply);
    const body = MonitorInput.safeParse(request.body);
    if (!body.success) return reply.code(400).send(inputError(body.error));
    await kumaAdmin.edit(request.params.id, body.data);
    noteMonitor(request, request.params.id, body.data.name, 'monitor changed');
    return { done: true };
  });
  for (const what of ['pause', 'resume', 'delete'] as const) {
    app.post<{ Params: { id: string }; Body: { name?: unknown } | null }>(
      `/api/v1/monitors/:id/${what}`,
      async (request, reply) => {
        if (!kumaAdmin) return notSetUp(reply);
        await kumaAdmin.change(request.params.id, what);
        const name = String(request.body?.name ?? '') || `Monitor ${request.params.id}`;
        noteMonitor(request, request.params.id, name.slice(0, 150), `monitor ${what}d`);
        return { done: true };
      },
    );
  }
  function noteMonitor(request: FastifyRequest, id: string, name: string, what: string): void {
    history.note({ itemId: `site:${id}`, name, by: devices.nameOf(request.deviceId), what });
  }

  // Our own sentences may be shown. Everything else could hold an address.
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof SourceError) {
      return reply.code(424).send({ error: 'upstream', message: error.message });
    }
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) request.log.error(error);
    return reply.code(status).send({ error: status >= 500 ? 'internal' : 'invalid_request' });
  });

  // Sends the whole state whenever it changes, and at least every few seconds. A
  // client that hears nothing for longer knows the connection is dead.
  app.register(async (scope) => {
    await scope.register(websocket, { options: { maxPayload: 1024 } });
    scope.get('/api/v1/stream', { websocket: true }, (socket, request) => {
      const { deviceId } = request;
      let lastContent = '';
      let lastSent = 0;
      const send = (state: State) => {
        // Checked every time, so a revoked phone is cut off within one interval.
        if (!devices.isActive(deviceId)) socket.close(4403, 'device_refused');
        else if (socket.bufferedAmount > MAX_UNSENT_BYTES) socket.terminate();
        else {
          const content = contentOf(state);
          if (content === lastContent && Date.now() - lastSent < HEARTBEAT_MS) return;
          lastContent = content;
          lastSent = Date.now();
          socket.send(JSON.stringify(State.parse(state)));
        }
      };
      const unsubscribe = monitor.subscribe(send);
      socket.on('close', unsubscribe);
      socket.on('error', unsubscribe);
      send(monitor.current());
    });
  });

  return app;
}

async function follow(
  actions: Actions,
  task: string,
  done: (result: string) => void,
): Promise<void> {
  const limit = Date.now() + TASK_LIMIT_MS;
  let failures = 0;
  while (Date.now() < limit) {
    await new Promise((resolve) => setTimeout(resolve, TASK_POLL_MS).unref());
    try {
      const result = await actions.result(task);
      failures = 0;
      if (result !== null) {
        done(result);
        return;
      }
    } catch (error) {
      failures += 1;
      // The line may be down for a while. The task goes on without us.
      if (failures > 120) throw error;
    }
  }
}

const notSetUp = (reply: FastifyReply) => reply.code(404).send({ error: 'not_set_up' });

function inputError(error: z.ZodError): { error: string; message: string } {
  const issue = error.issues[0];
  return {
    error: 'invalid_input',
    message: `${String(issue?.path[0] ?? 'input')}: ${issue?.message ?? 'invalid'}`,
  };
}

/** Everything except the times of the checks, which change on every read. */
function contentOf(state: State): string {
  const sources = state.sources.map((source) => ({ ...source, checkedAt: '' }));
  return JSON.stringify({ ...state, generatedAt: '', sources });
}

function bearer(request: FastifyRequest): string {
  return /^Bearer (\S+)$/.exec(request.headers.authorization ?? '')?.[1] ?? '';
}
