import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { History } from './history.js';
import { HistoryPage, State } from './model.js';
import type { Monitor } from './monitor.js';
import type { Source } from './sources/source.js';

const MAX_UNSENT_BYTES = 1_000_000;

const EventsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  before: z.coerce.number().int().positive().optional(),
});

export interface ServerOptions {
  sources: readonly Source[];
  monitor: Monitor;
  history: History;
  version: string;
  logLevel?: string;
}

export function buildServer(options: ServerOptions): FastifyInstance {
  const { sources, monitor, history, version, logLevel } = options;
  // Until device pairing exists (phase 2) this API has no authentication, so it
  // must be impossible to put real data behind it.
  if (sources.some((source) => !source.demo)) {
    throw new Error('Real sources need device authentication, which does not exist yet');
  }

  const app = Fastify({
    logger:
      logLevel && logLevel !== 'silent'
        ? { level: logLevel, redact: ['req.headers.authorization', 'req.headers.cookie'] }
        : false,
  });

  app.addHook('onSend', async (_request, reply) => {
    reply.header('cache-control', 'no-store');
    reply.header('x-content-type-options', 'nosniff');
  });

  app.get('/healthz', () => ({ status: 'ok', version }));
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

  // Sends the whole state after every check. A client that hears nothing for a
  // few intervals knows the connection is dead.
  app.register(async (scope) => {
    await scope.register(websocket, { options: { maxPayload: 1024 } });
    scope.get('/api/v1/stream', { websocket: true }, (socket) => {
      const send = (state: State) => {
        if (socket.bufferedAmount > MAX_UNSENT_BYTES) socket.terminate();
        else socket.send(JSON.stringify(State.parse(state)));
      };
      const unsubscribe = monitor.subscribe(send);
      socket.on('close', unsubscribe);
      socket.on('error', unsubscribe);
      send(monitor.current());
    });
  });

  return app;
}
