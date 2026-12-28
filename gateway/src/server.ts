import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Devices } from './devices.js';
import type { History } from './history.js';
import { HistoryPage, State } from './model.js';
import type { Monitor } from './monitor.js';
import type { Push } from './push.js';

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
  version: string;
  logLevel?: string;
}

export function buildServer(options: ServerOptions): FastifyInstance {
  const { monitor, history, devices, push, version, logLevel } = options;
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

/** Everything except the times of the checks, which change on every read. */
function contentOf(state: State): string {
  const sources = state.sources.map((source) => ({ ...source, checkedAt: '' }));
  return JSON.stringify({ ...state, generatedAt: '', sources });
}

function bearer(request: FastifyRequest): string {
  return /^Bearer (\S+)$/.exec(request.headers.authorization ?? '')?.[1] ?? '';
}
