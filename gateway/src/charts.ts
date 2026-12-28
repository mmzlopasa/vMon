import { z } from 'zod';
import { getText } from './sources/http.js';
import { SourceError, type ChartRef } from './sources/source.js';

export const Range = z.enum(['1h', '24h', '7d']);
export type Range = z.infer<typeof Range>;

/** Time in milliseconds and a percentage. */
export type Point = [number, number];
export interface Chart {
  cpu: Point[];
  memory: Point[];
  disk: Point[];
}

const Series = z.array(z.object({ timestamp: z.number(), value: z.number() })).nullish();
const Machines = z.record(z.string(), z.object({ cpu: Series, memory: Series, disk: Series }));
const Answer = z.object({ data: Machines, nodeData: Machines });

const MAX_POINTS = 120;
const CACHE_MS = 30_000;

/** Pulse keeps the history of the numbers, so the gateway only asks for it. */
export class Charts {
  readonly #options: { url: string; token: string };
  readonly #cache = new Map<Range, { at: number; answer: Promise<z.infer<typeof Answer>> }>();

  constructor(options: { url: string; token: string }) {
    this.#options = options;
  }

  async read(ref: ChartRef, range: Range): Promise<Chart> {
    let entry = this.#cache.get(range);
    if (!entry || Date.now() - entry.at > CACHE_MS) {
      entry = { at: Date.now(), answer: this.#load(range) };
      this.#cache.set(range, entry);
      entry.answer.catch(() => this.#cache.delete(range));
    }
    const series = (await entry.answer)[ref.family][ref.id];
    return {
      cpu: thin(series?.cpu),
      memory: thin(series?.memory),
      disk: thin(series?.disk),
    };
  }

  async #load(range: Range): Promise<z.infer<typeof Answer>> {
    const text = await getText(
      `${this.#options.url}/api/charts?range=${range}`,
      { 'x-api-token': this.#options.token },
      AbortSignal.timeout(20_000),
    );
    try {
      return Answer.parse(JSON.parse(text));
    } catch {
      throw new SourceError('Pulse answered in an unexpected format (charts)');
    }
  }
}

/** Averages neighbours, so a phone never gets more points than it can draw. */
function thin(series: z.infer<typeof Series>): Point[] {
  const points = (series ?? []).filter((point) => Number.isFinite(point.value));
  const size = Math.max(1, Math.ceil(points.length / MAX_POINTS));
  const result: Point[] = [];
  for (let start = 0; start < points.length; start += size) {
    const part = points.slice(start, start + size);
    const mean = part.reduce((sum, point) => sum + point.value, 0) / part.length;
    const value = Math.min(100, Math.max(0, Math.round(mean * 10) / 10));
    result.push([part.at(-1)?.timestamp ?? 0, value]);
  }
  return result;
}
