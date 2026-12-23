import type { Clock } from '@mondapac/shared-kernel';

/** What a load answers; `keep: false` is answered but not remembered (a source did not answer). */
export interface Loaded<T> {
  readonly value: T;
  readonly keep: boolean;
}

/**
 * The answers of one process for a few seconds, so many visitors at one moment cost one read. Two
 * calls for the same key at once share one load. When it is full the oldest answer goes first; a
 * failed load is never kept. Only for answers that are the same for everyone: the key names all
 * they depend on, the Market first.
 */
export class BriefMemory<T> {
  readonly #kept = new Map<string, { readonly value: T; readonly until: number }>();
  readonly #loading = new Map<string, Promise<T>>();

  constructor(
    private readonly clock: Clock,
    private readonly ttlMs: number,
    private readonly maxEntries: number,
  ) {}

  read(key: string, load: () => Promise<Loaded<T>>): Promise<T> {
    const kept = this.#kept.get(key);
    if (kept !== undefined && kept.until > this.#now()) return Promise.resolve(kept.value);
    const running = this.#loading.get(key);
    if (running !== undefined) return running;
    const started = this.#load(key, load).finally(() => this.#loading.delete(key));
    this.#loading.set(key, started);
    return started;
  }

  #now(): number {
    return this.clock.now().epochMilliseconds;
  }

  async #load(key: string, load: () => Promise<Loaded<T>>): Promise<T> {
    // The time is taken before the read: an answer is never served longer than the limit after
    // its facts were true.
    const until = this.#now() + this.ttlMs;
    const { value, keep } = await load();
    this.#kept.delete(key);
    if (!keep) return value;
    // Every answer lives the same time, so the first one entered is the first to expire.
    for (const oldest of this.#kept.keys()) {
      if (this.#kept.size < this.maxEntries) break;
      this.#kept.delete(oldest);
    }
    this.#kept.set(key, { value, until });
    return value;
  }
}
