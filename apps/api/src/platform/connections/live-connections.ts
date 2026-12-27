import { Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { Id, MarketContext, MarketId } from '@mondapac/shared-kernel';
import type { AppConfig } from '../config/app-config';
import type { HostedMarketContexts } from '../languages/hosted-market-contexts';
import type { UnitOfWork } from '../unit-of-work/unit-of-work';
import type { ConnectionCatalogue, ConnectionService } from './connection-service';
import type { ConnectionRecord, ConnectionStore } from './connection-store';
import { ConnectionValues } from './connection-values';
import { ConnectionUnreadableError, type ConnectionVault } from './connection-vault';
import type { ConnectionOffReason, ConnectionState, Connections } from './connections';

/**
 * How often each process reads the versions of the stored connections (one small read per Market). A
 * change made on another server counts here within this time; the server that made it reads at once.
 */
export const CONNECTIONS_REFRESH_MS = 15_000;

/** What this process holds of one stored connection. */
interface Held {
  readonly version: number;
  readonly valueId: Id<'ServiceConnectionValue'> | null;
  readonly state: ConnectionState;
}

/**
 * {@link Connections} over the store: every process holds the opened values in memory and follows the
 * versions. A key is opened only when its version moved. A database or key service that does not answer
 * leaves what is held, except where the store already says that it no longer counts. Logs name the
 * service and the reason, never a value.
 */
export class LiveConnections implements Connections, OnModuleInit, OnModuleDestroy {
  readonly #logger = new Logger('LiveConnections');
  /** By the Market whose rows were read; absent until its first good read. */
  readonly #held = new Map<MarketId, ReadonlyMap<string, Held>>();
  #timer: NodeJS.Timeout | null = null;
  #running: Promise<void> | null = null;
  /** The round after the running one, shared by everyone who asked during it. */
  #queued: Promise<void> | null = null;

  constructor(
    private readonly deps: {
      readonly catalogue: ConnectionCatalogue;
      readonly store: ConnectionStore;
      readonly vault: ConnectionVault;
      readonly unitOfWork: UnitOfWork;
      readonly hosted: Pick<HostedMarketContexts, 'all'>;
      readonly config: AppConfig;
    },
    private readonly refreshMs: number = CONNECTIONS_REFRESH_MS,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.refresh();
    this.#timer = setInterval(() => void this.refresh(), this.refreshMs);
    this.#timer.unref();
  }

  onModuleDestroy(): void {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
  }

  stateOf(marketId: MarketId, code: string): ConnectionState {
    const service = this.deps.catalogue.find(code);
    if (service === null) throw new Error(`"${code}" is not a declared connection`);
    // A shared service has one row, in whichever hosted Market it was saved.
    const markets =
      service.scope === 'site' ? this.deps.hosted.all().map((one) => one.marketId) : [marketId];
    const reads = markets.map((id) => this.#held.get(id));
    for (const rows of reads) {
      const held = rows?.get(code);
      if (held !== undefined) return held.state;
    }
    // Without every read, a stored removal could be missed: off, not the server's value.
    if (reads.includes(undefined)) return none('starting');
    if (service.offered?.(this.deps.config) === false) return none('not-offered');
    const values = service.serverValues(this.deps.config, marketId);
    if (values === null) return none('not-set');
    return {
      source: 'server',
      revision: `server:${marketId}`,
      values: new ConnectionValues(values),
    };
  }

  /**
   * Follows every hosted Market; never throws. A call during a round waits for the next one, because
   * the running one may have read before the caller's change; all such calls share that next round.
   */
  refresh(): Promise<void> {
    if (this.#running === null) return (this.#running = this.#roundAfter(Promise.resolve()));
    return (this.#queued ??= this.#roundAfter(this.#running));
  }

  #roundAfter(before: Promise<void>): Promise<void> {
    return before
      .then(() => Promise.all(this.deps.hosted.all().map((market) => this.#followSafely(market))))
      .then(() => {
        // In one step, so that no call in between starts a round beside the queued one.
        this.#running = this.#queued;
        this.#queued = null;
      });
  }

  /** Nothing throws today; if it ever does, the other Markets and the next rounds still count. */
  async #followSafely(market: MarketContext): Promise<void> {
    try {
      await this.#follow(market);
    } catch {
      this.#logger.error({ msg: 'connections.round-failed', marketId: market.marketId });
    }
  }

  /** Reads one Market's rows; what is switched off counts at once, and each opened set as it is read. */
  async #follow(market: MarketContext): Promise<void> {
    const { store, unitOfWork, catalogue } = this.deps;
    const before = this.#held.get(market.marketId);
    let records: readonly ConnectionRecord[];
    try {
      const read = await unitOfWork.run(market, async () => ok(await store.list(market)), {
        readOnly: true,
      });
      if (!read.ok) throw new Error('the read answered an error');
      records = read.value;
    } catch {
      this.#logger.warn({ msg: 'connections.snapshot-kept', marketId: market.marketId });
      return;
    }
    const next = new Map<string, Held>();
    const moved: (() => Promise<void>)[] = [];
    for (const record of records) {
      const service = catalogue.find(record.service);
      // A service this release does not know is nobody's: nothing asks for it.
      if (service === null) continue;
      const known = before?.get(record.service);
      const { version, currentValueId: valueId } = record;
      if (known?.version === version) next.set(service.code, known);
      else if (valueId === null) {
        next.set(service.code, { version, valueId, state: none('removed', revisionOf(record)) });
      } else if (service.offered?.(this.deps.config) === false) {
        next.set(service.code, {
          ...{ version, valueId },
          state: none('not-offered', revisionOf(record)),
        });
      } else if (service.accountConfirmation === true && record.confirmedValueId !== valueId) {
        // Closed at once, and not opened: the key before it is not used either.
        next.set(service.code, {
          ...{ version, valueId },
          state: none('unconfirmed', revisionOf(record)),
        });
      } else {
        next.set(service.code, meanwhile(record, known, 'starting'));
        moved.push(async () => {
          next.set(service.code, await this.#open(market, service, record, valueId, known));
        });
      }
    }
    this.#held.set(market.marketId, next);
    // Together: one that waits for the key service does not hold up the others.
    await Promise.all(moved.map((open) => open()));
  }

  async #open(
    market: MarketContext,
    service: ConnectionService,
    record: ConnectionRecord,
    valueId: Id<'ServiceConnectionValue'>,
    known: Held | undefined,
  ): Promise<Held> {
    const { store, unitOfWork, vault } = this.deps;
    const { version } = record;
    const about = { service: service.code, version, marketId: market.marketId };
    try {
      const rows = await unitOfWork.run(
        market,
        async () => ok(await store.values(market, [valueId])),
        { readOnly: true },
      );
      if (!rows.ok) throw new Error('the read answered an error');
      const sealed = rows.value[0]?.sealed ?? null;
      if (sealed === null) throw new ConnectionUnreadableError();
      const values = await vault.open(service, market.marketId, valueId, sealed);
      this.#logger.log({ msg: 'connections.opened', ...about });
      return {
        version,
        valueId,
        state: {
          source: 'panel',
          revision: revisionOf(record),
          values: new ConnectionValues(values),
        },
      };
    } catch (error) {
      // Only a set that can never be opened is final. Anything else, such as a database or a key
      // service that did not answer, is tried again in the next round.
      const final = error instanceof ConnectionUnreadableError;
      this.#logger.error({
        msg: 'connections.not-opened',
        reason: final ? 'unreadable' : 'unavailable',
        ...about,
      });
      return final
        ? { version, valueId, state: none('unreadable', revisionOf(record)) }
        : meanwhile(record, known, 'unreadable');
    }
  }
}

const revisionOf = ({ id, version }: ConnectionRecord): string => `${id}:${version}`;

/**
 * What counts while the set in force is not open. What is held stays only while the store still keeps
 * it, as the set in force or the one before: not after a leak. Version 0 never matches, so the next
 * round tries again.
 */
function meanwhile(
  record: ConnectionRecord,
  known: Held | undefined,
  reason: 'starting' | 'unreadable',
): Held {
  const stored =
    known !== undefined &&
    known.valueId !== null &&
    (known.valueId === record.currentValueId || known.valueId === record.previousValueId);
  return stored
    ? { ...known, version: 0 }
    : { version: 0, valueId: null, state: none(reason, revisionOf(record)) };
}

const none = (reason: ConnectionOffReason, revision: string = reason): ConnectionState => ({
  source: 'none',
  revision,
  reason,
});
