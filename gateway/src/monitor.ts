import type { History } from './history.js';
import type { State } from './model.js';
import type { Snapshot, Source } from './sources/source.js';
import {
  buildState,
  expired,
  readSource,
  readSources,
  SOURCE_TIMEOUT_MS,
  type Reading,
} from './state.js';

export interface MonitorOptions {
  sources: readonly Source[];
  history: History;
  /** How often to read when nobody is watching. */
  intervalMs: number;
  /** How often to read while a phone is connected. */
  liveIntervalMs?: number;
  timeoutMs?: number;
  now?: () => Date;
  /** Called after every reading, also when no phone is watching. */
  onState?: (state: State) => void;
  onError?: (error: unknown) => void;
}

/**
 * Reads every source on its own timer, so a slow one never holds back the
 * others, and keeps the latest state.
 */
export class Monitor {
  readonly #options: Required<MonitorOptions>;
  readonly #readings = new Map<string, Reading>();
  readonly #lastKnown = new Map<string, Snapshot>();
  readonly #listeners = new Set<(state: State) => void>();
  readonly #timers = new Map<string, { timer: NodeJS.Timeout; run: () => void }>();
  #state: State;
  #running = false;

  constructor(options: MonitorOptions) {
    this.#options = {
      liveIntervalMs: options.intervalMs,
      timeoutMs: SOURCE_TIMEOUT_MS,
      now: () => new Date(),
      onState: () => undefined,
      onError: () => undefined,
      ...options,
    };
    // Until the first check is done, nothing is known.
    this.#state = {
      ...buildState([], this.#options.now()),
      demo: options.sources.some((source) => source.demo),
    };
  }

  async start(): Promise<void> {
    this.#running = true;
    await this.check();
    for (const source of this.#options.sources) this.#schedule(source);
  }

  stop(): void {
    this.#running = false;
    for (const { timer } of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
  }

  /** Never returns an old state as if it were current. */
  current(): State {
    const { now, intervalMs, timeoutMs } = this.#options;
    const limit = now().getTime() - (3 * intervalMs + timeoutMs);
    const old = [...this.#readings.values()].some((r) => Date.parse(r.health.checkedAt) < limit);
    return old ? expired(this.#state) : this.#state;
  }

  subscribe(listener: (state: State) => void): () => void {
    this.#listeners.add(listener);
    // The first watcher should not wait for the end of a slow interval.
    if (this.#listeners.size === 1) {
      for (const { timer, run } of [...this.#timers.values()]) {
        clearTimeout(timer);
        run();
      }
    }
    return () => this.#listeners.delete(listener);
  }

  /** Reads everything once. */
  async check(): Promise<void> {
    const { sources, now, timeoutMs } = this.#options;
    this.#accept(await readSources(sources, now, timeoutMs));
  }

  #accept(readings: readonly Reading[]): void {
    const { sources, history, now, onState, onError } = this.#options;
    for (const reading of readings) {
      this.#readings.set(reading.source.id, reading);
      if (reading.snapshot) this.#lastKnown.set(reading.source.id, reading.snapshot);
    }
    const at = now();
    const all = sources.flatMap((source) => this.#readings.get(source.id) ?? []);
    this.#state = buildState(all, at, this.#lastKnown);
    try {
      history.record(readings, at);
    } catch (error) {
      // A full disk must not stop the monitoring itself.
      onError(error);
    }
    const state = this.current();
    try {
      onState(state);
    } catch (error) {
      onError(error);
    }
    for (const listener of this.#listeners) listener(state);
  }

  #schedule(source: Source): void {
    if (!this.#running) return;
    const { now, intervalMs, liveIntervalMs, timeoutMs, onError } = this.#options;
    const run = () => {
      this.#timers.delete(source.id);
      void readSource(source, now, timeoutMs)
        .then((reading) => {
          if (this.#running) this.#accept([reading]);
        })
        .catch(onError)
        .finally(() => this.#schedule(source));
    };
    const wait = this.#listeners.size > 0 ? liveIntervalMs : intervalMs;
    this.#timers.set(source.id, { timer: setTimeout(run, wait), run });
  }
}
