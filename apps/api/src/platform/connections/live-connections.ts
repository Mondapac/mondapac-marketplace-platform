import { Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { Id, MarketContext, MarketId } from '@mondapac/shared-kernel';
import type { AppConfig } from '../config/app-config';
import type { HostedMarketContexts } from '../languages/hosted-market-contexts';
import type { UnitOfWork } from '../unit-of-work/unit-of-work';
import type { ConnectionCatalogue, ConnectionService } from './connection-service';
import type { ConnectionRecord, ConnectionStore } from './connection-store';
import { ConnectionValues } from './connection-values';
import { ConnectionVaultUnavailableError, type ConnectionVault } from './connection-vault';
import type { ConnectionState, Connections } from './connections';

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
    const values = service.serverValues(this.deps.config, marketId);
    if (values === null) return none('not-set');
    return { source: 'server', revision: 'server', values: new ConnectionValues(values) };
  }

  /**
   * Follows every hosted Market; never throws. Calls that overlap share the read after the one
   * running.
   */
  async refresh(): Promise<void> {
    const before = this.#running;
    const mine = (async () => {
      if (before !== null) await before;
      await Promise.all(this.deps.hosted.all().map((market) => this.#follow(market)));
    })();
    this.#running = mine;
    await mine;
    if (this.#running === mine) this.#running = null;
  }

  async #follow(market: MarketContext): Promise<void> {
    const { store, unitOfWork, catalogue } = this.deps;
    const held = this.#held.get(market.marketId) ?? new Map<string, Held>();
    try {
      const read = await unitOfWork.run(market, async () => ok(await store.list(market)), {
        readOnly: true,
      });
      if (!read.ok) throw new Error('the read answered an error');
      const next = new Map<string, Held>();
      for (const record of read.value) {
        const service = catalogue.find(record.service);
        // A service this release does not know is nobody's: nothing asks for it.
        if (service === null) continue;
        const known = held.get(record.service);
        next.set(
          record.service,
          known !== undefined && known.version === record.version
            ? known
            : await this.#read(market, service, record, known),
        );
      }
      this.#held.set(market.marketId, next);
    } catch {
      this.#logger.warn({ msg: 'connections.snapshot-kept', marketId: market.marketId });
    }
  }

  async #read(
    market: MarketContext,
    service: ConnectionService,
    record: ConnectionRecord,
    known: Held | undefined,
  ): Promise<Held> {
    const { store, unitOfWork, vault } = this.deps;
    const { version, currentValueId: valueId, previousValueId } = record;
    const revision = `${record.id}:${version}`;
    if (valueId === null) return { version, valueId, state: none('removed', revision) };
    const log = (reason: string) =>
      this.#logger.error({
        msg: 'connections.not-opened',
        service: service.code,
        reason,
        marketId: market.marketId,
      });
    try {
      const rows = await unitOfWork.run(
        market,
        async () => ok(await store.values(market, [valueId])),
        {
          readOnly: true,
        },
      );
      if (!rows.ok) throw new ConnectionVaultUnavailableError('the read answered an error');
      const sealed = rows.value[0]?.sealed ?? null;
      if (sealed === null) throw new Error('no such set');
      const values = await vault.open(service, market.marketId, valueId, sealed);
      this.#logger.log({
        msg: 'connections.opened',
        service: service.code,
        version,
        marketId: market.marketId,
      });
      return {
        version,
        valueId,
        state: { source: 'panel', revision, values: new ConnectionValues(values) },
      };
    } catch (error) {
      if (!(error instanceof ConnectionVaultUnavailableError)) {
        log('unreadable');
        return { version, valueId, state: none('unreadable', revision) };
      }
      log('unavailable');
      // Version 0 never matches, so the next round tries again. What is held stays only while the
      // store still keeps it as the set before this one: not after a leak.
      return known !== undefined && known.valueId !== null && known.valueId === previousValueId
        ? { ...known, version: 0 }
        : { version: 0, valueId: null, state: none('unreadable', revision) };
    }
  }
}

const none = (
  reason: 'not-set' | 'removed' | 'unreadable' | 'starting',
  revision: string = reason,
): ConnectionState => ({ source: 'none', revision, reason });
