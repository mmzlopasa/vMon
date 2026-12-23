import Fastify, { type FastifyInstance } from 'fastify';
import { State } from './model.js';
import type { Source } from './sources/source.js';
import { collectState } from './state.js';

export interface ServerOptions {
  sources: readonly Source[];
  version: string;
  logLevel?: string;
}

export function buildServer({ sources, version, logLevel }: ServerOptions): FastifyInstance {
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
  app.get('/api/v1/state', async () => State.parse(await collectState(sources)));

  return app;
}
