import { Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type {
  Clock,
  Id,
  IdGenerator,
  MarketContext,
  MarketId,
  Temporal,
} from '@mondapac/shared-kernel';
import type { AppConfig } from '../config/app-config';
import type { HostedMarketContexts } from '../languages/hosted-market-contexts';
import type { UnitOfWork } from '../unit-of-work/unit-of-work';
import {
  OVERLAP_HOURS,
  type ConnectionCatalogue,
  type ConnectionService,
  type PlainConnectionValues,
} from './connection-service';
import type { ConnectionFirstEvent, ConnectionRecord, ConnectionStore } from './connection-store';
import { ConnectionValues } from './connection-values';
import { ConnectionUnreadableError, type ConnectionVault } from './connection-vault';
import type { ConnectionOffReason, ConnectionState, Connections } from './connections';

/**
 * How often each process reads the versions of the stored connections (one small read per Market). A
 * change made on another server counts here within this time; the server that made it reads at once.
 */
export const CONNECTIONS_REFRESH_MS = 15_000;

/** The signing secrets before the last change; nothing else of that set is held. */
interface Overlap {
  readonly secrets: ConnectionValues;
  /** The fields that changed; a secret that stayed the same has no one before it. */
  readonly fields: readonly string[];
  readonly until: Temporal.Instant;
}

/** What this process holds of one stored connection. */
interface Held {
  readonly version: number;
  readonly valueId: Id<'ServiceConnectionValue'> | null;
  readonly state: HeldState;
  readonly overlap: Overlap | null;
}
type InUse = Extract<ConnectionState, { readonly source: 'panel' | 'server' }>;
type HeldState = Exclude<ConnectionState, InUse> | Omit<InUse, 'overlap'>;

/** A first event this process has seen and not written yet. */
interface SeenEvent {
  readonly marketId: MarketId;
  readonly event: ConnectionFirstEvent;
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
  /** The sets and fields whose first event this process knows, and those still to write. */
  readonly #known = new Set<string>();
  readonly #toWrite = new Map<string, SeenEvent>();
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
      readonly clock: Clock;
      readonly ids: IdGenerator;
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
    const { state, overlap } = this.#inForce(marketId, code).held;
    if (state.source === 'none') return state;
    return {
      ...state,
      overlap: overlap === null ? null : { until: overlap.until, fields: overlap.fields },
    };
  }

  siteStateOf(code: string): ConnectionState {
    if (this.deps.catalogue.find(code)?.scope !== 'site') {
      throw new Error(`"${code}" is not a connection of the whole site`);
    }
    // Every hosted Market answers the same for it.
    return this.stateOf(this.deps.hosted.all()[0]!.marketId, code);
  }

  signedWith(
    marketId: MarketId,
    code: string,
    field: string,
    matches: (secret: string) => boolean,
  ): boolean {
    const service = this.deps.catalogue.find(code);
    if (service?.fields.find((one) => one.code === field)?.webhook !== true) {
      throw new Error(`"${code}" signs no event with "${field}"`);
    }
    const { held, rowMarketId } = this.#inForce(marketId, code);
    if (held.state.source === 'none') return false;
    // Both are always compared, so the time taken does not say which one matched.
    const now = held.state.values.has(field) && matches(held.state.values.get(field));
    const before =
      (held.overlap?.secrets.has(field) ?? false)
        ? matches(held.overlap!.secrets.get(field))
        : false;
    if (now && held.valueId !== null) this.#sawEvent(rowMarketId, code, field, held.valueId);
    return now || before;
  }

  /** What counts now, with the Market whose rows it is from; an overlap that has ended is left out. */
  #inForce(
    marketId: MarketId,
    code: string,
  ): { readonly held: Held; readonly rowMarketId: MarketId } {
    const service = this.deps.catalogue.find(code);
    if (service === null) throw new Error(`"${code}" is not a declared connection`);
    const without = (state: HeldState) => ({
      held: { version: 0, valueId: null, state, overlap: null },
      rowMarketId: marketId,
    });
    // A shared service has one row, in whichever hosted Market it was saved.
    const markets =
      service.scope === 'site' ? this.deps.hosted.all().map((one) => one.marketId) : [marketId];
    for (const rowMarketId of markets) {
      const held = this.#held.get(rowMarketId)?.get(code);
      if (held === undefined) continue;
      const ended =
        held.overlap !== null &&
        held.overlap.until.epochMilliseconds <= this.deps.clock.now().epochMilliseconds;
      return { held: ended ? { ...held, overlap: null } : held, rowMarketId };
    }
    // Without every read, a stored removal could be missed: off, not the server's value.
    if (!markets.every((id) => this.#held.has(id))) return without(none('starting'));
    if (service.offered?.(this.deps.config) === false) return without(none('not-offered'));
    const values = service.serverValues(this.deps.config, marketId);
    if (values === null) return without(none('not-set'));
    return without({
      source: 'server',
      revision: `server:${marketId}`,
      values: new ConnectionValues(values),
    });
  }

  /** Remembers the first event of a saved secret; the next round writes it. */
  #sawEvent(
    marketId: MarketId,
    service: string,
    field: string,
    valueId: Id<'ServiceConnectionValue'>,
  ): void {
    const key = [marketId, service, field, valueId].join('|');
    if (this.#known.has(key)) return;
    this.#known.add(key);
    const firstEventAt = this.deps.clock.now();
    this.#toWrite.set(key, { marketId, event: { service, field, valueId, firstEventAt } });
  }

  /** Writes what {@link #sawEvent} kept; what cannot be written now is tried in the next round. */
  async #writeEvents(market: MarketContext): Promise<void> {
    const { store, unitOfWork, ids } = this.deps;
    const seen = [...this.#toWrite].filter(([, { marketId }]) => marketId === market.marketId);
    if (seen.length === 0) return;
    try {
      const written = await unitOfWork.run(market, async () => {
        for (const [, { event }] of seen) {
          await store.saveFirstEvent(market, ids.next<'ServiceConnectionEvent'>(), event);
        }
        return ok(null);
      });
      if (!written.ok) throw new Error('the write answered an error');
      for (const [key] of seen) this.#toWrite.delete(key);
    } catch {
      this.#logger.warn({ msg: 'connections.events-not-written', marketId: market.marketId });
    }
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
      await this.#writeEvents(market);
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
      // Its keys are the server's own (ADR-0086): no row, an old removal too, takes their place.
      if (service.serverOnly?.(this.deps.config) === true) continue;
      const known = before?.get(record.service);
      const { version, currentValueId: valueId } = record;
      if (known?.version === version) next.set(service.code, known);
      else if (valueId === null) {
        const state = none('removed', revisionOf(record));
        next.set(service.code, { version, valueId, state, overlap: null });
      } else if (service.offered?.(this.deps.config) === false) {
        next.set(service.code, {
          ...{ version, valueId, overlap: null },
          state: none('not-offered', revisionOf(record)),
        });
      } else if (service.accountConfirmation === true && record.confirmedValueId !== valueId) {
        // Closed at once, and not opened: the key before it is not used either.
        next.set(service.code, {
          ...{ version, valueId, overlap: null },
          state: none('unconfirmed', revisionOf(record)),
        });
      } else {
        next.set(service.code, meanwhile(record, known, 'starting', this.deps.clock.now()));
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
      const overlap = await this.#overlap(market, service, record, values);
      return {
        // Not certain what counted before: tried again in the next round, with the new set in use.
        version: overlap === 'unavailable' ? 0 : version,
        valueId,
        overlap: overlap === 'unavailable' ? null : overlap,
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
        ? { version, valueId, state: none('unreadable', revisionOf(record)), overlap: null }
        : meanwhile(record, known, 'unreadable', this.deps.clock.now());
    }
  }

  /**
   * The signing secrets that were in force right before the set of now, while they still count: those
   * of the kept set after a replacement or a restore, those of the server after the very first save.
   * A set that an admin removed or marked as leaked is never one of them.
   */
  async #overlap(
    market: MarketContext,
    service: ConnectionService,
    record: ConnectionRecord,
    inForce: PlainConnectionValues,
  ): Promise<Overlap | null | 'unavailable'> {
    const { store, unitOfWork, vault, clock, config } = this.deps;
    const fields = service.fields.filter(({ webhook }) => webhook === true);
    if (fields.length === 0) return null;
    const of = (values: PlainConnectionValues, until: Temporal.Instant): Overlap | null => {
      const changed = fields.flatMap(({ code }): [string, string][] => {
        const value = values[code];
        return value === undefined || value === inForce[code] ? [] : [[code, value]];
      });
      if (changed.length === 0) return null;
      const secrets = new ConnectionValues(Object.fromEntries(changed));
      return { until, secrets, fields: changed.map(([code]) => code) };
    };
    if (record.version === 1) {
      const values = service.serverValues(config, market.marketId);
      return values === null ? null : of(values, record.updatedAt.add({ hours: OVERLAP_HOURS }));
    }
    const { previousValueId, lastAction } = record;
    if (previousValueId === null || (lastAction !== 'replaced' && lastAction !== 'restored')) {
      return null;
    }
    try {
      const rows = await unitOfWork.run(
        market,
        async () => ok(await store.values(market, [previousValueId])),
        { readOnly: true },
      );
      if (!rows.ok) throw new Error('the read answered an error');
      const { sealed = null, expiresAt = null } = rows.value[0] ?? {};
      if (sealed === null || expiresAt === null) return null;
      if (expiresAt.epochMilliseconds <= clock.now().epochMilliseconds) return null;
      return of(await vault.open(service, market.marketId, previousValueId, sealed), expiresAt);
    } catch (error) {
      const final = error instanceof ConnectionUnreadableError;
      this.#logger.warn({
        msg: 'connections.overlap-not-opened',
        reason: final ? 'unreadable' : 'unavailable',
        ...{ service: service.code, version: record.version, marketId: market.marketId },
      });
      return final ? null : 'unavailable';
    }
  }
}

const revisionOf = ({ id, version }: ConnectionRecord): string => `${id}:${version}`;

/**
 * What counts while the set in force is not open. What is held stays only while the store still keeps
 * it, as the set in force or, for a day, the one before: not after a leak. The secrets before it belong to
 * an older change, so they end now. Version 0 never matches, so the next round tries again.
 */
function meanwhile(
  record: ConnectionRecord,
  known: Held | undefined,
  reason: 'starting' | 'unreadable',
  now: Temporal.Instant,
): Held {
  const stored =
    known !== undefined &&
    known.valueId !== null &&
    (known.valueId === record.currentValueId ||
      (known.valueId === record.previousValueId &&
        now.epochMilliseconds < record.updatedAt.add({ hours: OVERLAP_HOURS }).epochMilliseconds));
  if (stored) {
    // A held set that cannot be opened says nothing about the one that could not be read now.
    const { state } = known;
    return {
      ...{ ...known, version: 0, overlap: null },
      state: state.source === 'none' ? { ...state, retrying: true } : state,
    };
  }
  return {
    ...{ version: 0, valueId: null, overlap: null },
    state: { ...none(reason, revisionOf(record)), retrying: true },
  };
}

const none = (
  reason: ConnectionOffReason,
  revision: string = reason,
): Exclude<ConnectionState, InUse> => ({ source: 'none', revision, reason });
