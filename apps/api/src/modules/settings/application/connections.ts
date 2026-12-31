import { err, ok, parseId } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Id,
  IdGenerator,
  MarketContext,
  Result,
  Temporal,
} from '@mondapac/shared-kernel';
import {
  type ConnectionFieldIssue,
  connectionFallbacks,
  connectionHints,
  connectionClashes,
  connectionIssues,
  overlapIssues,
  type ConnectionCatalogue,
  type ConnectionFieldKind,
  type ConnectionScope,
  type ConnectionService,
  type PlainConnectionValues,
} from '../../../platform/connections/connection-service';
import type {
  ConnectionAction,
  ConnectionCheckRecord,
  ConnectionRecord,
  ConnectionStore,
  ConnectionValueRecord,
} from '../../../platform/connections/connection-store';
import {
  ConnectionUnreadableError,
  ConnectionVaultUnavailableError,
  type ConnectionVault,
  type ConnectionVaultMode,
} from '../../../platform/connections/connection-vault';
import type { ConnectionValues } from '../../../platform/connections/connection-values';
import type { ConnectionOffReason } from '../../../platform/connections/connections';
import type { LiveConnections } from '../../../platform/connections/live-connections';
import type { AppConfig } from '../../../platform/config/app-config';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { HostedMarketContexts } from '../../../platform/languages/hosted-market-contexts';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import { SETTINGS_CONNECTIONS_STEP_UP } from '../contracts/step-up';
import { ConnectionChanged, ConnectionDrafted } from '../domain/audit';
import { ConnectionChangedEvent, type ConnectionServiceCode } from '../domain/events';
import {
  countedTest,
  stillCounts,
  stoppedBy,
  type ConnectionTestDependencies,
  type ConnectionTestFailure,
} from './connection-tests';
import type { AdminNames } from './ports/admin-names';
import type { SettingsDependencies } from './settings-dependencies';
import { adminAccountId, stepUpFailure, type SettingsFailure } from './settings-flow';

// Settings > Connections (ADR-0080): the keys of outside services. A new set of values is sealed and
// stored as a draft first; the two-step code is given for that draft, so it covers the service, the
// values and the version they replace. Restore, remove and "leaked" name the service and its version.
// No answer, audit row, event or log of this file holds a value: only the last four characters that the
// service allows.

/** Whether a service is on in the Market now, by the setting that another page owns. */
export type ConnectionSwitch = (context: CallContext) => boolean | Promise<boolean>;

export interface ConnectionsDependencies extends ConnectionTestDependencies {
  readonly settings: Pick<SettingsDependencies, 'unitOfWork' | 'audit' | 'clock' | 'stepUp'>;
  readonly catalogue: ConnectionCatalogue;
  readonly store: ConnectionStore;
  readonly vault: Pick<ConnectionVault, 'mode' | 'refusal' | 'seal' | 'open'>;
  readonly live: Pick<LiveConnections, 'stateOf' | 'refresh'>;
  readonly hosted: Pick<HostedMarketContexts, 'all'>;
  readonly outbox: OutboxWriter;
  readonly names: AdminNames;
  readonly ids: IdGenerator;
  readonly markets: Pick<MarketRegistry, 'get'>;
  readonly config: AppConfig;
  /**
   * When this process read its environment. The last test of a server's value counts only from then on:
   * before it the value may have been another one.
   */
  readonly startedAt: Temporal.Instant;
  /** By service: whether its own switch, on another page, is on. A service without one is always on. */
  readonly switches: ReadonlyMap<string, ConnectionSwitch>;
}

export type ConnectionBlock =
  /** This server has no wrapping key, or the one it has may not keep these values. */
  | 'settings.connections-no-key-store'
  | 'settings.connection-high-risk'
  /** One set for every Market, and this stack hosts more than one (ADR-0080 decision 4). */
  | 'settings.connection-shared-by-markets'
  /** This server may not use the service at all; a key it still holds can only be taken away. */
  | 'settings.connection-not-offered'
  /** This server is not told which account at the service is ours. */
  | 'settings.connection-account-not-set'
  /** The service's keys are set on this server only (Stripe in live mode, ADR-0086). */
  | 'settings.connection-server-only'
  /** This server lacks its own part of the set-up, which is not a value of the panel. */
  | 'settings.connection-server-not-ready';

export type ConnectionFailure =
  | SettingsFailure
  | ConnectionTestFailure
  | { readonly code: ConnectionBlock }
  | { readonly code: 'settings.connection-not-found' }
  /** The draft was used, replaced, too old, or another admin's. */
  | { readonly code: 'settings.connection-draft-not-found' }
  | { readonly code: 'settings.connection-nothing-to-restore' }
  | { readonly code: 'settings.connection-nothing-to-remove' }
  /** No set of the panel in force waits for its account to be confirmed. */
  | { readonly code: 'settings.connection-nothing-to-confirm' }
  /** The key service did not answer; nothing was changed. */
  | { readonly code: 'settings.connections-unavailable' };

/** How long a draft waits for its two-step code. */
export const CONNECTION_DRAFT_MINUTES = 15;
/** How long the set before the last change can be restored. */
export const CONNECTION_RESTORE_HOURS = 24;
export const CONNECTION_HISTORY_ROWS = 50;

/** What an admin can do without entering a value; each has its own step-up subject. */
export const CONNECTION_COMMANDS = ['restore', 'remove', 'leaked', 'confirm'] as const;
export type ConnectionCommand = (typeof CONNECTION_COMMANDS)[number];

export const connectionDraftSubject = (
  draft: Pick<ConnectionValueRecord, 'id' | 'seenVersion'>,
): string => `${draft.id}:${draft.seenVersion}`;

export const connectionCommandSubject = (
  command: ConnectionCommand,
  service: string,
  version: number,
): string => `${command}:${service}:${version}`;

export interface ConnectionView {
  readonly service: string;
  readonly scope: ConnectionScope;
  /** 0 until the panel held it once. */
  readonly version: number;
  /** Where the values this server uses come from. */
  readonly source: 'panel' | 'server' | 'none';
  /** Why there are none; null otherwise. */
  readonly reason: Exclude<ConnectionOffReason, 'unconfirmed'> | null;
  /**
   * Whether the account of the set in force was confirmed; until then the service cannot use it. Null:
   * nothing to confirm, because the service does not ask for it or the panel holds no set.
   */
  readonly accountConfirmed: boolean | null;
  /** Whether a new set needs that confirmation before the service can use it. */
  readonly needsAccount: boolean;
  readonly fields: readonly {
    readonly code: string;
    readonly kind: ConnectionFieldKind;
    readonly hint: string | null;
    /** The whole value in use, of a `public` field alone; null for every other kind. */
    readonly value: string | null;
    /** Whether a first save may leave it blank: the field has a fallback. */
    readonly optional: boolean;
    /** False: the values in use have none for it (the server's own set may lack one). */
    readonly set: boolean;
    /** The service signs its events with it. */
    readonly webhook: boolean;
    /** When the first event signed with the value in use came; null while none has. */
    readonly firstEventAt: Temporal.Instant | null;
    /** Until when events signed with the secret before it count too; null: they don't. */
    readonly overlapUntil: Temporal.Instant | null;
  }[];
  readonly lastAction: ConnectionAction | null;
  readonly updatedAt: Temporal.Instant | null;
  readonly updatedBy: string | null;
  /** Null: nothing to restore. */
  readonly restorableUntil: Temporal.Instant | null;
  /** The last four characters of what a restore brings back, by field; null: nothing to restore. */
  readonly restorableHints: Readonly<Record<string, string | null>> | null;
  /** Whether the service itself is on: `always` when it has no switch. A key never moves it. */
  readonly inUse: 'on' | 'off' | 'always';
  /** The Market's address to register with the service, null inside it when the Market has none. */
  readonly callback: { readonly address: string | null } | null;
  /** Whether entered values are tested before they are saved. */
  readonly tested: boolean;
  /** Whether the values in use can be tested now. */
  readonly testable: boolean;
  /** Nothing is saved or restored for it unless the service answers the test. */
  readonly mustAnswer: boolean;
  /** The last test of the values in use; null when they were never tested. */
  readonly check: Pick<ConnectionCheckRecord, 'outcome' | 'checkedAt'> | null;
  /** Why nothing can be saved for it here; null when it can. A high-risk value is refused on save. */
  readonly blockedBy: ConnectionBlock | null;
  readonly subjects: Readonly<Record<ConnectionCommand, string>>;
}

export interface ConnectionsView {
  readonly storage: ConnectionVaultMode;
  readonly services: readonly ConnectionView[];
}

type Values = ReadonlyMap<Id<'ServiceConnectionValue'>, ConnectionValueRecord>;

const byId = (rows: readonly ConnectionValueRecord[]): Values =>
  new Map(rows.map((row) => [row.id, row]));

/** The set a restore would bring back now, or null. */
function restorable(
  record: ConnectionRecord | null,
  values: Values,
  now: Temporal.Instant,
): (ConnectionValueRecord & { readonly expiresAt: Temporal.Instant }) | null {
  const row = record?.previousValueId == null ? undefined : values.get(record.previousValueId);
  if (row === undefined || row.sealed === null || row.expiresAt === null) return null;
  const { expiresAt } = row;
  return expiresAt.epochMilliseconds > now.epochMilliseconds ? { ...row, expiresAt } : null;
}

const pointersOf = (record: ConnectionRecord): readonly Id<'ServiceConnectionValue'>[] =>
  [record.currentValueId, record.previousValueId].filter((id) => id !== null);

/** One set of keys for more than one Market: an admin of one Market must not change it for another. */
const isSharedByMarkets = (deps: ConnectionsDependencies, service: ConnectionService): boolean =>
  service.scope === 'site' && deps.hosted.all().length > 1;

/** Why this server keeps nothing for the service, whatever the values are. */
function blockOf(
  deps: ConnectionsDependencies,
  service: ConnectionService,
): ConnectionBlock | null {
  if (service.offered?.(deps.config) === false) return 'settings.connection-not-offered';
  if (isSharedByMarkets(deps, service)) {
    return 'settings.connection-shared-by-markets';
  }
  if (service.serverOnly?.(deps.config) === true) return 'settings.connection-server-only';
  if (service.canSave?.(deps.config) === false) return 'settings.connection-account-not-set';
  if (deps.vault.mode === 'none') return 'settings.connections-no-key-store';
  if (deps.vault.mode === 'file' && service.highRisk === true) {
    return 'settings.connection-high-risk';
  }
  return service.isServerReady?.(deps.config) === false
    ? 'settings.connection-server-not-ready'
    : null;
}

const isUsedIn = (
  deps: ConnectionsDependencies,
  { marketId }: MarketContext,
  service: ConnectionService,
): boolean => service.usedIn === undefined || service.usedIn(deps.markets.get(marketId));

/**
 * Whether the panel never held the service and the server's own value counts, or would count if this
 * server offered the service: then there is something to take away.
 */
const heldByServer = (
  deps: ConnectionsDependencies,
  { marketId }: MarketContext,
  service: ConnectionService,
): boolean =>
  service.offered?.(deps.config) === false
    ? service.serverValues(deps.config, marketId) !== null
    : deps.live.stateOf(marketId, service.code).source === 'server';

/** The declared service a value can be entered, tested or restored for in this Market, or null. */
function usedService(
  deps: ConnectionsDependencies,
  market: MarketContext,
  code: unknown,
): ConnectionService | null {
  const service = deps.catalogue.find(code);
  return service !== null && isUsedIn(deps, market, service) ? service : null;
}

/**
 * An admin reads the page: every service of the Market, or with a stored key, and what this server uses
 * for it right now. One that this server does not offer is left out, unless there is a key of it to
 * take away.
 */
export async function viewConnections(
  deps: ConnectionsDependencies,
  context: CallContext,
): Promise<Result<ConnectionsView, SettingsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  await deps.live.refresh();
  const read = await deps.settings.unitOfWork.run(
    market,
    async () => {
      const records = await deps.store.list(market);
      const ids = records.flatMap(pointersOf);
      const values = await deps.store.values(market, ids);
      return ok({
        checks: await deps.store.checks(market, ids),
        events: await deps.store.firstEvents(market, ids),
        records: new Map(records.map((row) => [row.service, row])),
        values: byId(values),
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { records, values, checks, events } = read.value;
  const names = await deps.names.namesOf(
    context,
    [...records.values()].map(({ updatedBy }) => updatedBy),
  );
  const switchedOn = new Map(
    await Promise.all(
      [...deps.switches].map(async ([service, isOn]) => [service, await isOn(context)] as const),
    ),
  );
  const config = deps.markets.get(market.marketId);
  const now = deps.settings.clock.now();
  const shown = deps.catalogue.list().filter((service) => {
    const record = records.get(service.code);
    if (service.offered?.(deps.config) === false) {
      return record === undefined
        ? heldByServer(deps, market, service)
        : pointersOf(record).some((id) => values.get(id)?.sealed != null);
    }
    return record !== undefined || isUsedIn(deps, market, service);
  });
  const services = shown.map((service): ConnectionView => {
    const record = records.get(service.code) ?? null;
    const state = deps.live.stateOf(market.marketId, service.code);
    const current = record?.currentValueId == null ? undefined : values.get(record.currentValueId);
    const version = record?.version ?? 0;
    const before = restorable(record, values, now);
    const inForce = state.source === 'server' ? null : (record?.currentValueId ?? undefined);
    const check = checks.find(
      (row) =>
        row.service === service.code &&
        row.valueId === inForce &&
        (inForce !== null || row.checkedAt.epochMilliseconds >= deps.startedAt.epochMilliseconds),
    );
    const on = switchedOn.get(service.code);
    const waits = state.source === 'none' && state.reason === 'unconfirmed';
    const accountConfirmed =
      service.accountConfirmation === true && record?.currentValueId != null
        ? record.confirmedValueId === record.currentValueId
        : null;
    return {
      service: service.code,
      scope: service.scope,
      version,
      source: waits ? 'panel' : state.source,
      reason: state.source === 'none' && state.reason !== 'unconfirmed' ? state.reason : null,
      accountConfirmed,
      needsAccount: service.accountConfirmation === true,
      fields: service.fields.map(({ code, kind, fallback, webhook = false }) => ({
        ...{ code, kind, webhook },
        hint: current?.hints[code] ?? null,
        value:
          kind === 'public' && state.source !== 'none' && state.values.has(code)
            ? state.values.get(code)
            : null,
        optional: fallback !== undefined,
        set: state.source !== 'none' && state.values.has(code),
        // Known only of a saved secret: of the server's own nobody can say which value an event had.
        firstEventAt:
          events.find((row) => row.field === code && row.valueId === inForce)?.firstEventAt ?? null,
        overlapUntil:
          state.source !== 'none' && state.overlap?.fields.includes(code) === true
            ? state.overlap.until
            : null,
      })),
      lastAction: record?.lastAction ?? null,
      updatedAt: record?.updatedAt ?? null,
      updatedBy: record === null ? null : (names.get(record.updatedBy) ?? null),
      restorableUntil: before?.expiresAt ?? null,
      restorableHints: before?.hints ?? null,
      inUse: on === undefined ? 'always' : on ? 'on' : 'off',
      callback:
        service.callbackAddress === undefined ? null : { address: service.callbackAddress(config) },
      tested: service.probe !== undefined,
      testable: service.probe !== undefined && (state.source !== 'none' || waits),
      mustAnswer: service.mustAnswer === true,
      check: check === undefined ? null : { outcome: check.outcome, checkedAt: check.checkedAt },
      blockedBy: blockOf(deps, service),
      subjects: {
        restore: connectionCommandSubject('restore', service.code, version),
        remove: connectionCommandSubject('remove', service.code, version),
        leaked: connectionCommandSubject('leaked', service.code, version),
        confirm: connectionCommandSubject('confirm', service.code, version),
      },
    };
  });
  return ok({ storage: deps.vault.mode, services });
}

export interface ConnectionHistoryView {
  readonly version: number;
  readonly action: ConnectionAction;
  readonly hints: Readonly<Record<string, string | null>> | null;
  readonly changedAt: Temporal.Instant;
  readonly changedBy: string | null;
}

/** The last changes of one service, the newest first. */
export async function viewConnectionHistory(
  deps: ConnectionsDependencies,
  context: CallContext,
  input: { readonly service?: unknown },
): Promise<Result<readonly ConnectionHistoryView[], ConnectionFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const service = deps.catalogue.find(input.service);
  if (service === null) return err({ code: 'settings.connection-not-found' });
  const { market } = context;
  const read = await deps.settings.unitOfWork.run(
    market,
    async () => ok(await deps.store.history(market, service.code, CONNECTION_HISTORY_ROWS)),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const names = await deps.names.namesOf(
    context,
    read.value.map(({ changedBy }) => changedBy),
  );
  return ok(read.value.map((row) => ({ ...row, changedBy: names.get(row.changedBy) ?? null })));
}

const invalid = (path: string, code: string) =>
  err({ code: 'validation.failed' as const, fields: [{ path, code }] });

/** The entered values by field, trimmed; a field left out or blank is not in it. Null: not a set. */
function enteredValues(service: ConnectionService, raw: unknown): Record<string, string> | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const entered: Record<string, string> = {};
  for (const [code, value] of Object.entries(raw)) {
    if (!service.fields.some((field) => field.code === code)) return null;
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string') return null;
    if (value.trim() !== '') entered[code] = value.trim();
  }
  return entered;
}

export interface DraftConnectionInput {
  readonly service?: unknown;
  readonly values?: unknown;
  readonly expectedVersion?: unknown;
  /** True: go on when the service gives no answer; a refusal always stops it. */
  readonly acceptUnchecked?: unknown;
}

export interface DraftedConnection {
  readonly id: Id<'ServiceConnectionValue'>;
  /** What the two-step code is asked for. */
  readonly subject: string;
  readonly expiresAt: Temporal.Instant;
}

const versionOf = (record: ConnectionRecord | null): number => record?.version ?? 0;

/**
 * Values the service it stays apart from uses now, wherever that one has them from. Asked whenever a set
 * is about to come in force too, not only when it is entered: the other service may have changed since.
 */
async function clashesOf(
  { catalogue, live }: ConnectionsDependencies,
  { marketId }: MarketContext,
  service: ConnectionService,
  values: PlainConnectionValues,
): Promise<readonly ConnectionFieldIssue[]> {
  const other = service.apartFrom === undefined ? null : catalogue.find(service.apartFrom);
  if (other === null) return [];
  // Another server may have changed it a moment ago.
  await live.refresh();
  const state = live.stateOf(marketId, other.code);
  if (state.source === 'none') return [];
  const used = new Set(other.fields.map(({ code }) => state.values.get(code)));
  return connectionClashes(service, values, used);
}

const refusedValues = (issues: readonly ConnectionFieldIssue[]) =>
  err({
    code: 'validation.failed' as const,
    fields: issues.map(({ path, code }) => ({ path: `values.${path}`, code })),
  });

/**
 * An admin enters values for a service. Nothing is in force yet: the whole set is sealed and waits
 * {@link CONNECTION_DRAFT_MINUTES} minutes for the code. A field left blank keeps the value the panel
 * already holds. The service is asked first: values it refuses are never stored. It ends every other
 * open draft of the service.
 */
export async function draftConnection(
  deps: ConnectionsDependencies,
  context: CallContext,
  input: DraftConnectionInput,
): Promise<Result<DraftedConnection, ConnectionFailure>> {
  const { market } = context;
  const { unitOfWork, clock, audit } = deps.settings;
  const by = adminAccountId(context);
  if (by === null) return err({ code: 'access.denied' });
  const service = usedService(deps, market, input.service);
  if (service === null) return err({ code: 'settings.connection-not-found' });
  const seen = input.expectedVersion;
  if (!Number.isSafeInteger(seen) || (seen as number) < 0) {
    return invalid('expectedVersion', 'type');
  }
  const block = blockOf(deps, service);
  if (block !== null) return err({ code: block });
  const entered = enteredValues(service, input.values);
  if (entered === null) return invalid('values', 'value');

  // The key service is asked outside a unit: first to open the set in force, then to seal the new one.
  const read = await unitOfWork.run(
    market,
    async () => {
      const record = await deps.store.find(market, service.code);
      const id = record?.currentValueId ?? null;
      const [current] = id === null ? [] : await deps.store.values(market, [id]);
      return ok({ record, current });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { record, current } = read.value;
  if (versionOf(record) !== seen) return err({ code: 'settings.conflict' });
  let saved: PlainConnectionValues = {};
  let sealed;
  const id = deps.ids.next<'ServiceConnectionValue'>();
  let values: PlainConnectionValues;
  let outcome: ConnectionCheckRecord['outcome'] | null;
  try {
    if (current?.sealed != null) {
      saved = await deps.vault
        .open(service, market.marketId, current.id, current.sealed)
        .catch((error: unknown) => {
          // A set that cannot be opened is replaced whole.
          if (error instanceof ConnectionUnreadableError) return {};
          throw error;
        });
    }
    values = { ...connectionFallbacks(service), ...saved, ...entered };
    const own = connectionIssues(service, values);
    // The signing secrets of now count beside the new ones for a day, wherever they are kept.
    if (record === null) await deps.live.refresh();
    const inUse = deps.live.stateOf(market.marketId, service.code);
    const before =
      record === null && inUse.source === 'server' ? plainOf(service, inUse.values) : saved;
    const found = own.length > 0 ? own : overlapIssues(service, values, before);
    const issues = found.length > 0 ? found : await clashesOf(deps, market, service, values);
    if (issues.length > 0) return refusedValues(issues);
    if (service.fields.every(({ code }) => values[code] === saved[code])) {
      return invalid('values', 'unchanged');
    }
    if (deps.vault.refusal(service, values) === 'high-risk') {
      return err({ code: 'settings.connection-high-risk' });
    }
    const tested = await countedTest(deps, context, by, service, values, 'save');
    if (!tested.ok) return tested;
    outcome = tested.value;
    const stop = stoppedBy(outcome, input.acceptUnchecked, service);
    if (stop !== null) return err(stop);
    sealed = await deps.vault.seal(service, market.marketId, id, values);
  } catch (error) {
    if (error instanceof ConnectionVaultUnavailableError) {
      return err({ code: 'settings.connections-unavailable' });
    }
    throw error;
  }
  const now = clock.now();
  const draft: ConnectionValueRecord = {
    id,
    service: service.code,
    seenVersion: versionOf(record),
    sealed,
    hints: connectionHints(service, values),
    createdAt: now,
    createdBy: by,
    appliedAt: null,
    expiresAt: now.add({ minutes: CONNECTION_DRAFT_MINUTES }),
  };
  return unitOfWork.run<DraftedConnection, ConnectionFailure>(market, async () => {
    await deps.store.lock(market, service.code);
    const again = await deps.store.find(market, service.code);
    if (versionOf(again) !== seen) return err({ code: 'settings.conflict' });
    await deps.store.eraseExpired(market, now);
    await deps.store.addDraft(market, draft);
    if (outcome !== null) {
      await saveCheck(deps, market, by, { service: service.code, valueId: id, outcome });
    }
    // A signing secret that stays the same keeps its first event.
    if (current !== undefined) {
      for (const event of await deps.store.firstEvents(market, [current.id])) {
        if (values[event.field] !== saved[event.field]) continue;
        const eventId = deps.ids.next<'ServiceConnectionEvent'>();
        await deps.store.saveFirstEvent(market, eventId, { ...event, valueId: id });
      }
    }
    await audit.record(
      context,
      ConnectionDrafted.entry(id, {
        after: {
          service: service.code as ConnectionServiceCode,
          seenVersion: draft.seenVersion,
          test: outcome ?? 'not-tested',
        },
      }),
    );
    return ok({ id, subject: connectionDraftSubject(draft), expiresAt: draft.expiresAt! });
  });
}

/** The server's own set, without the fields it lacks. */
const plainOf = (service: ConnectionService, values: ConnectionValues): PlainConnectionValues =>
  Object.fromEntries(
    service.fields.flatMap(({ code }) => (values.has(code) ? [[code, values.get(code)]] : [])),
  );

const saveCheck = (
  deps: ConnectionsDependencies,
  market: MarketContext,
  by: Id<'Account'>,
  check: Pick<ConnectionCheckRecord, 'service' | 'valueId' | 'outcome'>,
): Promise<void> =>
  deps.store.saveCheck(market, deps.ids.next<'ServiceConnectionCheck'>(), {
    ...check,
    checkedAt: deps.settings.clock.now(),
    checkedBy: by,
  });

export interface TestedConnection {
  readonly outcome: ConnectionCheckRecord['outcome'];
}

/** What the store holds of a service now, with its two sets. */
async function readRecord(
  deps: ConnectionsDependencies,
  market: MarketContext,
  service: ConnectionService,
) {
  return deps.settings.unitOfWork.run(
    market,
    async () => {
      const record = await deps.store.find(market, service.code);
      const ids = record === null ? [] : pointersOf(record);
      return ok({
        record,
        values: byId(await deps.store.values(market, ids)),
        checks: await deps.store.checks(market, ids),
      });
    },
    { readOnly: true },
  );
}

/** Asks the outside service whether it accepts the values in use; keeps the outcome for the page. */
export async function testConnection(
  deps: ConnectionsDependencies,
  context: CallContext,
  input: { readonly service?: unknown },
): Promise<Result<TestedConnection, ConnectionFailure>> {
  const { market } = context;
  const by = adminAccountId(context);
  if (by === null) return err({ code: 'access.denied' });
  const service = usedService(deps, market, input.service);
  if (service === null) return err({ code: 'settings.connection-not-found' });
  if (service.offered?.(deps.config) === false) {
    return err({ code: 'settings.connection-not-offered' });
  }
  await deps.live.refresh();
  const read = await readRecord(deps, market, service);
  if (!read.ok) return read;
  const { record, values } = read.value;
  const current = record?.currentValueId == null ? undefined : values.get(record.currentValueId);
  const state = deps.live.stateOf(market.marketId, service.code);
  let plain: PlainConnectionValues;
  if (record === null && state.source === 'server') {
    plain = plainOf(service, state.values);
  } else if (current?.sealed != null) {
    const opened = await openStored(deps, market, service, current);
    if (!opened.ok) return opened;
    plain = opened.value;
  } else return err({ code: 'settings.connection-nothing-to-test' });
  const tested = await countedTest(deps, context, by, service, plain, 'button');
  if (!tested.ok) return tested;
  const outcome = tested.value;
  if (outcome === null) return err({ code: 'settings.connection-not-testable' });
  const valueId = current?.id ?? null;
  return deps.settings.unitOfWork.run<TestedConnection, ConnectionFailure>(market, async () => {
    await saveCheck(deps, market, by, { service: service.code, valueId, outcome });
    return ok({ outcome });
  });
}

async function openStored(
  deps: ConnectionsDependencies,
  market: MarketContext,
  service: ConnectionService,
  { id, sealed }: ConnectionValueRecord,
): Promise<Result<PlainConnectionValues, ConnectionFailure>> {
  try {
    return ok(await deps.vault.open(service, market.marketId, id, sealed!));
  } catch (error) {
    // Unreadable or unavailable: either way nothing can be asked with it now.
    if (
      error instanceof ConnectionVaultUnavailableError ||
      error instanceof ConnectionUnreadableError
    ) {
      return err({ code: 'settings.connections-unavailable' });
    }
    throw error;
  }
}

/** Refuses a stored set that would share a value with the service it stays apart from. */
async function stillApart(
  deps: ConnectionsDependencies,
  market: MarketContext,
  service: ConnectionService,
  stored: ConnectionValueRecord,
): Promise<Result<null, ConnectionFailure>> {
  const opened = await openStored(deps, market, service, stored);
  if (!opened.ok) return opened;
  const issues = await clashesOf(deps, market, service, opened.value);
  return issues.length > 0 ? refusedValues(issues) : ok(null);
}

/**
 * Tests the set a restore would bring back, outside its unit. The restore is sent twice, without and
 * with the two-step code, so an outcome of the last minutes is not asked for again.
 */
async function testBeforeRestore(
  deps: ConnectionsDependencies,
  context: CallContext,
  by: Id<'Account'>,
  service: ConnectionService,
  input: ConnectionCommandInput,
): Promise<Result<null, ConnectionFailure>> {
  const { market } = context;
  if (service.probe === undefined && service.apartFrom === undefined) return ok(null);
  const read = await readRecord(deps, market, service);
  if (!read.ok) return read;
  const { record, values, checks } = read.value;
  if (versionOf(record) !== input.expectedVersion) return err({ code: 'settings.conflict' });
  const now = deps.settings.clock.now();
  const before = restorable(record, values, now);
  if (before === null) return err({ code: 'settings.connection-nothing-to-restore' });
  if (service.apartFrom !== undefined) {
    const apart = await stillApart(deps, market, service, before);
    if (!apart.ok) return apart;
  }
  const last = checks.find(({ valueId }) => valueId === before.id);
  if (stillCounts(last, now, input.acceptUnchecked, service)) return ok(null);
  const opened = await openStored(deps, market, service, before);
  if (!opened.ok) return opened;
  const tested = await countedTest(deps, context, by, service, opened.value, 'save');
  if (!tested.ok) return tested;
  const outcome = tested.value;
  if (outcome === null) return ok(null);
  const saved = await deps.settings.unitOfWork.run(market, async () => {
    await saveCheck(deps, market, by, { service: service.code, valueId: before.id, outcome });
    return ok(null);
  });
  if (!saved.ok) return saved;
  const stop = stoppedBy(outcome, input.acceptUnchecked, service);
  return stop === null ? ok(null) : err(stop);
}

export interface ChangedConnection {
  readonly service: string;
  readonly version: number;
}

/** The next record and the end of the set it keeps for a restore. */
interface NextStep {
  readonly action: ConnectionAction;
  readonly currentValueId: Id<'ServiceConnectionValue'> | null;
  readonly previousValueId: Id<'ServiceConnectionValue'> | null;
  readonly previousExpiresAt: Temporal.Instant | null;
  /** What the last test of the set to put in force said; null when it was never tested, or none is. */
  readonly test: ConnectionCheckRecord['outcome'] | null;
}

/** The last test of one set, inside the open unit. */
async function testOf(
  deps: ConnectionsDependencies,
  market: MarketContext,
  valueId: Id<'ServiceConnectionValue'>,
): Promise<ConnectionCheckRecord['outcome'] | null> {
  const checks = await deps.store.checks(market, [valueId]);
  return checks.find((row) => row.valueId === valueId)?.outcome ?? null;
}

/**
 * Writes one change in the open unit: the next version, the history, the audit row, the event of the
 * bell, and the two-step code of exactly this subject, spent last. Any refusal rolls all of it back.
 */
async function applyStep(
  deps: ConnectionsDependencies,
  context: CallContext,
  by: Id<'Account'>,
  service: ConnectionService,
  record: ConnectionRecord | null,
  step: NextStep,
  subject: string,
): Promise<Result<ChangedConnection, ConnectionFailure>> {
  const { market } = context;
  const { clock, audit, stepUp } = deps.settings;
  const now = clock.now();
  const version = versionOf(record) + 1;
  const next: ConnectionRecord = {
    id: record?.id ?? deps.ids.next<'ServiceConnection'>(),
    service: service.code,
    scope: service.scope,
    version,
    lastAction: step.action,
    currentValueId: step.currentValueId,
    previousValueId: step.previousValueId,
    confirmedValueId:
      step.action === 'confirmed' ? step.currentValueId : (record?.confirmedValueId ?? null),
    updatedAt: now,
    updatedBy: by,
  };
  const applied = await deps.store.apply(market, {
    record: next,
    previousExpiresAt: step.previousExpiresAt,
  });
  if (!applied) return err({ code: 'settings.conflict' });
  const spent = await stepUp.consume(context, SETTINGS_CONNECTIONS_STEP_UP, subject);
  if (!spent.ok) return err(stepUpFailure(spent.error));
  const code = service.code as ConnectionServiceCode;
  await audit.record(
    context,
    ConnectionChanged.entry(next.id, {
      before: { version: version - 1, set: record?.currentValueId != null },
      after: {
        service: code,
        action: step.action,
        version,
        set: next.currentValueId !== null,
        test: step.test ?? 'not-tested',
        stepUpSessionId: spent.value.sessionId,
        stepUpVerifiedAt: spent.value.verifiedAt,
      },
    }),
  );
  await deps.outbox.append(context, [
    ConnectionChangedEvent.record({
      aggregateId: next.id,
      aggregateVersion: version,
      occurredAt: now,
      payload: { service: code, action: step.action },
    }),
  ]);
  return ok({ service: service.code, version });
}

/** Makes this server use what it just committed; the others follow within their refresh time. */
async function followed<T, E>(
  deps: ConnectionsDependencies,
  result: Result<T, E>,
): Promise<Result<T, E>> {
  if (result.ok) await deps.live.refresh();
  return result;
}

/** The admin who entered a draft puts it in force with the code given for it. */
export async function applyConnectionDraft(
  deps: ConnectionsDependencies,
  context: CallContext,
  input: { readonly draftId?: unknown },
): Promise<Result<ChangedConnection, ConnectionFailure>> {
  const { market } = context;
  const by = adminAccountId(context);
  if (by === null) return err({ code: 'access.denied' });
  const id =
    typeof input.draftId === 'string' ? parseId<'ServiceConnectionValue'>(input.draftId) : null;
  if (id === null || !id.ok) return err({ code: 'settings.connection-draft-not-found' });
  // Two drafts may hold the same value while neither is in force. Outside the unit, as the key service
  // is asked; two changes in the same instant on both services can still pass each other.
  const read = await deps.settings.unitOfWork.run(
    market,
    async () => ok((await deps.store.values(market, [id.value]))[0]),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const own = read.value;
  const its = deps.catalogue.find(own?.service);
  if (own?.sealed != null && own.createdBy === by && its?.apartFrom !== undefined) {
    const apart = await stillApart(deps, market, its, own);
    if (!apart.ok) return apart;
  }
  const result = await deps.settings.unitOfWork.run<ChangedConnection, ConnectionFailure>(
    market,
    async () => {
      // The service of a set never changes; everything else is read under its lock.
      const [entered] = await deps.store.values(market, [id.value]);
      const service = deps.catalogue.find(entered?.service);
      if (service !== null) await deps.store.lock(market, service.code);
      const now = deps.settings.clock.now();
      const [draft] = await deps.store.values(market, [id.value]);
      if (
        draft === undefined ||
        service === null ||
        draft.sealed === null ||
        draft.appliedAt !== null ||
        draft.createdBy !== by ||
        draft.expiresAt === null ||
        draft.expiresAt.epochMilliseconds <= now.epochMilliseconds
      ) {
        return err({ code: 'settings.connection-draft-not-found' });
      }
      const block = blockOf(deps, service);
      if (block !== null) return err({ code: block });
      const record = await deps.store.find(market, service.code);
      if (versionOf(record) !== draft.seenVersion) return err({ code: 'settings.conflict' });
      const previousValueId = record?.currentValueId ?? null;
      return applyStep(
        deps,
        context,
        by,
        service,
        record,
        {
          action: previousValueId === null ? 'saved' : 'replaced',
          currentValueId: draft.id,
          previousValueId,
          previousExpiresAt:
            previousValueId === null ? null : now.add({ hours: CONNECTION_RESTORE_HOURS }),
          test: await testOf(deps, market, draft.id),
        },
        connectionDraftSubject(draft),
      );
    },
  );
  return followed(deps, result);
}

export interface ConnectionCommandInput {
  readonly service?: unknown;
  readonly expectedVersion?: unknown;
  /** Only for a restore: go on when the service gives no answer. */
  readonly acceptUnchecked?: unknown;
}

/**
 * Restore, remove, mark as leaked or confirm the account, with the code given for that command, service and version.
 * - `restore` brings the set before the last change back and keeps the one it replaces until the same
 *   end, so going back and forth never makes the time longer. The set is tested first.
 * - `remove` switches the service off; the server's own value stays ignored. It can be restored.
 * - `leaked` does the same and erases every stored set at once, so nothing can be restored.
 * - `confirm` says that the set in force belongs to Mondapac's own account at the provider (ADR-0080
 *   decision 8). It moves no set and switches nothing on; the set can be used from then on.
 */
export async function runConnectionCommand(
  deps: ConnectionsDependencies,
  context: CallContext,
  command: ConnectionCommand,
  input: ConnectionCommandInput,
): Promise<Result<ChangedConnection, ConnectionFailure>> {
  const { market } = context;
  const by = adminAccountId(context);
  if (by === null) return err({ code: 'access.denied' });
  const service = deps.catalogue.find(input.service);
  if (service === null) return err({ code: 'settings.connection-not-found' });
  const seen = input.expectedVersion;
  if (!Number.isSafeInteger(seen) || (seen as number) < 0) {
    return invalid('expectedVersion', 'type');
  }
  // Nothing stands in the way of taking a stored key away, not even a missing wrapping key.
  if (command === 'restore' || command === 'confirm') {
    if (!isUsedIn(deps, market, service)) return err({ code: 'settings.connection-not-found' });
    const block = blockOf(deps, service);
    if (block !== null) return err({ code: block });
  }
  if (command === 'restore') {
    const tested = await testBeforeRestore(deps, context, by, service, input);
    if (!tested.ok) return tested;
  }
  const onServer = heldByServer(deps, market, service);
  const result = await deps.settings.unitOfWork.run<ChangedConnection, ConnectionFailure>(
    market,
    async () => {
      await deps.store.lock(market, service.code);
      const now = deps.settings.clock.now();
      const record = await deps.store.find(market, service.code);
      if (versionOf(record) !== seen) return err({ code: 'settings.conflict' });
      const values = byId(
        record === null ? [] : await deps.store.values(market, pointersOf(record)),
      );
      const before = restorable(record, values, now);
      const currentValueId = record?.currentValueId ?? null;
      let step: NextStep;
      if (command === 'restore') {
        if (before === null) return err({ code: 'settings.connection-nothing-to-restore' });
        step = {
          action: 'restored',
          currentValueId: before.id,
          previousValueId: currentValueId,
          previousExpiresAt: currentValueId === null ? null : before.expiresAt,
          test: await testOf(deps, market, before.id),
        };
      } else if (command === 'confirm') {
        if (
          service.accountConfirmation !== true ||
          currentValueId === null ||
          record?.confirmedValueId === currentValueId
        ) {
          return err({ code: 'settings.connection-nothing-to-confirm' });
        }
        // The set before it keeps its end, or stays gone when that has passed.
        const kept = record?.previousValueId ?? null;
        step = {
          action: 'confirmed',
          currentValueId,
          previousValueId: kept,
          previousExpiresAt: kept === null ? null : (values.get(kept)?.expiresAt ?? now),
          test: await testOf(deps, market, currentValueId),
        };
      } else {
        // A leaked key is taken out as long as it is stored, also when its restore time has passed.
        const stored =
          record?.previousValueId != null && values.get(record.previousValueId)?.sealed != null;
        // With no row, taking away the server's value would switch it off for every Market, for good.
        if (record === null && onServer && isSharedByMarkets(deps, service)) {
          return err({ code: 'settings.connection-shared-by-markets' });
        }
        // Nothing here could bring it back, and no row counts for it.
        if (record === null && service.serverOnly?.(deps.config) === true) {
          return err({ code: 'settings.connection-server-only' });
        }
        const something =
          currentValueId !== null ||
          (record === null && onServer) ||
          (command === 'leaked' && stored);
        if (!something) return err({ code: 'settings.connection-nothing-to-remove' });
        const kept = command === 'remove' ? currentValueId : null;
        step = {
          action: command === 'remove' ? 'removed' : 'leaked',
          currentValueId: null,
          previousValueId: kept,
          previousExpiresAt: kept === null ? null : now.add({ hours: CONNECTION_RESTORE_HOURS }),
          test: null,
        };
      }
      const subject = connectionCommandSubject(command, service.code, versionOf(record));
      return applyStep(deps, context, by, service, record, step, subject);
    },
  );
  return followed(deps, result);
}

/** The hourly clean-up: takes the values out of every set whose time has passed. */
export function eraseExpiredConnections(
  deps: Pick<ConnectionsDependencies, 'settings' | 'store'>,
  context: CallContext,
): Promise<Result<{ readonly erased: number }, never>> {
  const { market } = context;
  const { unitOfWork, clock } = deps.settings;
  return unitOfWork.run<{ readonly erased: number }, never>(market, async () =>
    ok({ erased: await deps.store.eraseExpired(market, clock.now()) }),
  );
}
