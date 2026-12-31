import { Injectable, Logger, type OnApplicationBootstrap, type Provider } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';

// How the admin Activity page names the record an audit row changed, and finds one by the number
// people use (docs/design/domain/platform-audit.md 10, decision D4). The audit holds ids only and
// the platform knows no module, so the module that owns a record registers a namer for its own
// target types. A namer runs as the caller: it goes through the module's own facade, which checks
// the module's own key. A name the caller may not see and a record that is gone look the same.
// Buyers and the people of a seller's team are never named: no module registers a namer for them.

/** Names records of one module's own target types, as the caller may see them. */
export interface AuditTargetNamer {
  /** Target types of the registering module, `<module>.<type>`. */
  readonly targetTypes: readonly string[];
  /**
   * The names by id, at most {@link AUDIT_NAME_BATCH} ids of one type. An id that has no name for
   * this caller is absent. Runs outside any unit of work.
   */
  namesOf(
    context: CallContext,
    targetType: string,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, string>>;
  /**
   * The id of the record whose number the caller typed (an order number), or null: not such a
   * number, no such record, or not the caller's to see.
   */
  find?(context: CallContext, text: string): Promise<string | null>;
}

export const AUDIT_NAME_BATCH = 100;
/** The whole naming of one page may take this long; what is not named by then shows its short id. */
export const AUDIT_NAME_TIMEOUT_MS = 1500;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface AuditTarget {
  readonly targetType: string;
  readonly targetId: string;
}
export const auditTargetKey = (target: AuditTarget): string =>
  `${target.targetType} ${target.targetId}`;

/** The namers of every module, sealed when the application has bootstrapped. */
@Injectable()
export class AuditTargetNames implements OnApplicationBootstrap {
  readonly #logger = new Logger('AuditTargetNames');
  readonly #namers = new Map<string, AuditTargetNamer>();
  readonly #finders: AuditTargetNamer[] = [];
  #sealed = false;

  register(owner: string, namer: AuditTargetNamer): void {
    if (this.#sealed) throw new Error('The audit target names are sealed');
    for (const type of namer.targetTypes) {
      if (!type.startsWith(`${owner}.`)) {
        throw new Error(`"${owner}" cannot name "${type}": a target type starts with its owner`);
      }
      if (this.#namers.has(type)) throw new Error(`The target type "${type}" is named twice`);
      this.#namers.set(type, namer);
    }
    if (namer.find !== undefined) this.#finders.push(namer);
  }

  onApplicationBootstrap(): void {
    this.#sealed = true;
  }

  get targetTypes(): readonly string[] {
    return [...this.#namers.keys()].sort();
  }

  /**
   * The names of `targets` by {@link auditTargetKey}. A namer that refuses, fails or is slow leaves
   * its records unnamed; the page still opens. Never call it inside a unit of work.
   */
  async namesOf(
    context: CallContext,
    targets: readonly AuditTarget[],
    timeoutMs = AUDIT_NAME_TIMEOUT_MS,
  ): Promise<ReadonlyMap<string, string>> {
    const byType = new Map<string, Set<string>>();
    for (const { targetType, targetId } of targets) {
      if (!this.#namers.has(targetType) || !UUID.test(targetId)) continue;
      const ids = byType.get(targetType) ?? new Set<string>();
      byType.set(targetType, ids.add(targetId));
    }
    const names = new Map<string, string>();
    let open = true;
    const work = [...byType].flatMap(([targetType, set]) => {
      const ids = [...set];
      const batches: Promise<void>[] = [];
      for (let start = 0; start < ids.length; start += AUDIT_NAME_BATCH) {
        const batch = ids.slice(start, start + AUDIT_NAME_BATCH);
        batches.push(
          this.#guard(context, targetType, async () => {
            const found = await this.#namers.get(targetType)!.namesOf(context, targetType, batch);
            // A late answer never changes a page that was already built.
            if (!open) return;
            for (const id of batch) {
              const name = found.get(id);
              if (name !== undefined && name !== '') {
                names.set(auditTargetKey({ targetType, targetId: id }), name);
              }
            }
          }),
        );
      }
      return batches;
    });
    if (work.length > 0) await this.#within(timeoutMs, Promise.all(work));
    open = false;
    return names;
  }

  /**
   * The record a typed number belongs to, from the first module that knows it; null for none, and
   * when no module answers in time. Never call it inside a unit of work.
   */
  async find(
    context: CallContext,
    text: string,
    timeoutMs = AUDIT_NAME_TIMEOUT_MS,
  ): Promise<string | null> {
    const ids = this.#finders.map(() => null as string | null);
    const work = this.#finders.map((finder, index) =>
      this.#guard(context, finder.targetTypes[0] ?? 'unknown', async () => {
        ids[index] = await finder.find!(context, text);
      }),
    );
    if (work.length > 0) await this.#within(timeoutMs, Promise.all(work));
    return ids.find((id) => id !== null && UUID.test(id)) ?? null;
  }

  async #guard(context: CallContext, targetType: string, run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error) {
      // The kind of failure only: never an id, a name or the typed text.
      this.#logger.warn({
        msg: 'audit.target-names.unavailable',
        targetType,
        error: error instanceof Error ? error.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
    }
  }

  async #within(timeoutMs: number, work: Promise<unknown>): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    });
    try {
      await Promise.race([work, limit]);
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * The one line of a module's Nest module that names its own records:
 * `providers: [registerAuditTargetNamer('sellers', [SELLERS_FACADE], (facade) => ({ ... }))]`.
 */
export function registerAuditTargetNamer<A extends readonly unknown[]>(
  owner: string,
  inject: { readonly [K in keyof A]: symbol | (abstract new (...args: never[]) => A[K]) },
  build: (...deps: A) => AuditTargetNamer,
): Provider {
  return {
    provide: Symbol(`audit-target-namer:${owner}`),
    inject: [AuditTargetNames, ...inject],
    useFactory: (names: AuditTargetNames, ...deps: unknown[]) => {
      names.register(owner, build(...(deps as unknown as A)));
      return owner;
    },
  };
}
