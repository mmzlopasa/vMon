import type { History } from './history.js';
import type { State } from './model.js';
import type { Snapshot, Source } from './sources/source.js';
import { buildState, expired, readSources, SOURCE_TIMEOUT_MS } from './state.js';

export interface MonitorOptions {
  sources: readonly Source[];
  history: History;
  intervalMs: number;
  timeoutMs?: number;
  now?: () => Date;
  onError?: (error: unknown) => void;
}

/** Reads the sources on a timer and keeps the latest state. */
export class Monitor {
  readonly #options: Required<MonitorOptions>;
  readonly #lastKnown = new Map<string, Snapshot>();
  readonly #listeners = new Set<(state: State) => void>();
  #state: State;
  #timer: NodeJS.Timeout | undefined;
  #running = false;

  constructor(options: MonitorOptions) {
    this.#options = {
      timeoutMs: SOURCE_TIMEOUT_MS,
      now: () => new Date(),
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
    await this.#tick();
  }

  stop(): void {
    this.#running = false;
    clearTimeout(this.#timer);
  }

  /** Never returns an old state as if it were current. */
  current(): State {
    const { now, intervalMs, timeoutMs } = this.#options;
    const age = now().getTime() - Date.parse(this.#state.generatedAt);
    return age > 3 * intervalMs + timeoutMs ? expired(this.#state) : this.#state;
  }

  subscribe(listener: (state: State) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async check(): Promise<void> {
    const { sources, history, now, timeoutMs, onError } = this.#options;
    const readings = await readSources(sources, now, timeoutMs);
    const at = now();
    this.#state = buildState(readings, at, this.#lastKnown);
    for (const { source, snapshot } of readings) {
      if (snapshot) this.#lastKnown.set(source.id, snapshot);
    }
    try {
      history.record(readings, at);
    } catch (error) {
      // A full disk must not stop the monitoring itself.
      onError(error);
    }
    for (const listener of this.#listeners) listener(this.#state);
  }

  async #tick(): Promise<void> {
    try {
      await this.check();
    } catch (error) {
      this.#options.onError(error);
    }
    if (this.#running) {
      this.#timer = setTimeout(() => void this.#tick(), this.#options.intervalMs);
    }
  }
}
