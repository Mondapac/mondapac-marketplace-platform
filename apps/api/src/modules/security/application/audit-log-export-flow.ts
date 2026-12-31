import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  MAX_AUDIT_LOG_IDS,
  type AuditLogFilter,
  type AuditLogRecord,
} from '../../../platform/audit/audit-log-reader';
import type { StepUpProofConsumer, StepUpRefusal } from '../../../platform/authz';
import {
  buildExportFile,
  checkExportSize,
  decimalOf,
  parseExportColumns,
  parseExportFormat,
  type ExportCell,
  type ExportFile,
  type ExportTooLarge,
  type SheetWriter,
} from '../../../platform/list-export';
import {
  listQueryInvalid,
  parseListQuery,
  type ListQueryFailure,
} from '../../../platform/list-query';
import { SECURITY_AUDIT_LOG_EXPORT_STEP_UP } from '../contracts/step-up';
import { AUDIT_LOG_TARGET_ID, AuditLogExported } from '../domain/audit';
import {
  auditValueKeysOf,
  fieldsOfEntry,
  hasGuardedValue,
  hasTwoStepProof,
  type AuditFieldSide,
  type AuditFieldView,
} from '../domain/audit-log-fields';
import {
  AUDIT_LOG_FILTER_KEYS,
  holds,
  itemOf,
  parseFilter,
  resolved,
  UUID,
  type AuditLogDependencies,
  type AuditLogInput,
  type AuditLogItem,
} from './audit-log-flow';
import { adminAccountId } from './respond-flow';

// The Activity list as a file (Audit log upgrade, PR 1.4). A row holds what the list shows and the
// values one opened record shows, by the same rule (platform-audit.md 10, D3): only a field its
// action declares, an amount only for an admin who holds the owning module's key, a session never.
// The limit of 300 opened records an hour does not count a file: every file takes a fresh two-step
// code of its own, holds at most 10,000 rows and leaves its own audit row.

/** The words of the file: those of the Activity page, by code. */
export interface AuditLogWords {
  readonly targetType: ReadonlyMap<string, string>;
  readonly field: ReadonlyMap<string, string>;
  readonly area: ReadonlyMap<string, string>;
  readonly module: ReadonlyMap<string, string>;
  readonly actor: ReadonlyMap<string, string>;
}
export const AUDIT_LOG_FILE_WORDS = Symbol('AUDIT_LOG_FILE_WORDS');

export interface AuditLogExportDependencies extends AuditLogDependencies {
  readonly stepUp: StepUpProofConsumer;
  readonly sheetWriter: SheetWriter;
  readonly words: AuditLogWords;
}

export type AuditLogExportFailure =
  | ListQueryFailure
  | ExportTooLarge
  | { readonly code: 'access.denied' | 'access.unavailable' }
  | { readonly code: 'security.audit-entry-not-found' }
  /**
   * identity did not name the team, or could not say what this admin may see: an admin would read as a
   * customer in the file, or a value as withheld.
   */
  | { readonly code: 'security.names-unavailable' }
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
    };

/** Chosen rows one export may name. */
export const AUDIT_LOG_EXPORT_MAX_IDS = 200;
/** The columns of the list that can be hidden: the file has the ones asked for, in that order. */
export const AUDIT_LOG_EXPORT_COLUMNS = ['changed', 'area', 'module', 'request'] as const;
type OptionalColumn = (typeof AUDIT_LOG_EXPORT_COLUMNS)[number];
/** The keys of the body: the filters and the order of the list, or `ids`. */
export const AUDIT_LOG_EXPORT_KEYS: readonly string[] = [
  ...AUDIT_LOG_FILTER_KEYS,
  'direction',
  'format',
  'columns',
  'ids',
];

const USE_CASE = 'security.export-audit-log';
const CHUNK = 500;
/** A file may wait longer for the names of its records than a page does. */
const NAMES_TIMEOUT_MS = 10_000;
const logger = new Logger('AuditLogExport');

export function parseIds(value: unknown): Result<readonly string[] | null, AuditLogExportFailure> {
  if (value === undefined) return ok(null);
  if (!Array.isArray(value) || value.length === 0) return listQueryInvalid('ids', 'type');
  if (value.length > AUDIT_LOG_EXPORT_MAX_IDS) {
    return err({ code: 'batch.too-large', max: AUDIT_LOG_EXPORT_MAX_IDS });
  }
  const ids = new Set<string>();
  for (const entry of value as unknown[]) {
    const id = typeof entry === 'string' ? entry.toLowerCase() : '';
    if (!UUID.test(id)) return listQueryInvalid('ids', 'format');
    ids.add(id);
  }
  return ok([...ids]);
}

export function stepUpFailure(refusal: StepUpRefusal): AuditLogExportFailure {
  if (
    refusal.code === 'second-factor.required' ||
    refusal.code === 'second-factor.enrolment-required'
  ) {
    return { code: refusal.code, actionKey: refusal.actionKey };
  }
  return { code: refusal.code === 'access.unavailable' ? 'access.unavailable' : 'access.denied' };
}

/**
 * `security.export-audit-log`: the chosen records (at most 200) or all that the filter matches (at
 * most 10,000; more is refused whole) as CSV or XLSX. The rows are fixed first, in a read-only
 * unit. The code is spent in the unit that writes the audit row, which holds the count and never the
 * filter, and the file starts after it: no row, no file. The audit never changes, so the chunks read
 * later are the rows that were counted.
 */
export async function exportAuditLog(
  deps: AuditLogExportDependencies,
  context: CallContext,
  input: AuditLogInput,
): Promise<Result<ExportFile, AuditLogExportFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const record = input ?? {};
  const stray = Object.keys(record).find((key) => !AUDIT_LOG_EXPORT_KEYS.includes(key));
  if (stray !== undefined) return listQueryInvalid(stray, 'unknown');
  const format = parseExportFormat(record.format);
  if (!format.ok) return format;
  const columns = parseExportColumns(record.columns, AUDIT_LOG_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const chosen = parseIds(record.ids);
  if (!chosen.ok) return chosen;
  if (chosen.value !== null) {
    // Which of the two was meant? A filter beside the ids would be left out in silence.
    const both = AUDIT_LOG_FILTER_KEYS.find((key) => record[key] !== undefined);
    if (both !== undefined) return listQueryInvalid(both, 'with-ids');
  }
  const query = parseListQuery(
    { direction: record.direction },
    {
      sorts: ['occurred'],
      defaultSort: 'occurred',
      defaultPageSize: 1,
      maxPageSize: 1,
      maxPage: 1,
    },
  );
  if (!query.ok) return query;
  const { direction } = query.value;
  const parsed = parseFilter(deps.directory, chosen.value === null ? record : {});
  if (!parsed.ok) return parsed;
  const filter = await resolved(deps, context, parsed.value);

  const fixed = await fixRows(deps, context, filter, chosen.value, direction);
  if (!fixed.ok) return fixed;
  const ids = fixed.value;
  const file = new FileRows(deps, context, ids, columns.value);
  // The first records are read and named before the code is spent: when identity cannot answer now, the
  // admin keeps the code.
  const first = await file.chunk(0);
  if (first === null) return err({ code: 'security.names-unavailable' });

  const written = await deps.unitOfWork.run<undefined, AuditLogExportFailure>(
    context.market,
    async () => {
      const spent = await deps.stepUp.consume(context, SECURITY_AUDIT_LOG_EXPORT_STEP_UP);
      if (!spent.ok) return err(stepUpFailure(spent.error));
      await deps.audit.record(
        context,
        AuditLogExported.entry(AUDIT_LOG_TARGET_ID, {
          after: {
            format: format.value,
            rowCount: ids.length,
            selection: chosen.value === null ? 'filter' : 'rows',
            stepUpSessionId: spent.value.sessionId,
            stepUpVerifiedAt: spent.value.verifiedAt,
          },
        }),
      );
      return ok(undefined);
    },
  );
  logger.log({
    msg: USE_CASE,
    outcome: written.ok ? 'done' : written.error.code,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  if (!written.ok) return written;
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'activity',
      sheetName: 'Activity',
      day: deps.clock.now().toString().slice(0, 10),
      groups: file.groups(first),
      sheetWriter: deps.sheetWriter,
    }),
  );
}

/** The ids of the file in the order of time. */
async function fixRows(
  deps: AuditLogExportDependencies,
  context: CallContext,
  filter: AuditLogFilter,
  chosen: readonly string[] | null,
  direction: 'asc' | 'desc',
): Promise<Result<readonly string[], AuditLogExportFailure>> {
  const { market } = context;
  const read = await deps.unitOfWork.run<readonly string[], AuditLogExportFailure>(
    market,
    async () => {
      if (chosen === null) {
        return ok(await deps.log.ids(market, filter, direction, MAX_AUDIT_LOG_IDS));
      }
      const rows = await deps.log.byIds(market, chosen);
      // A record never goes away, so one that is not here is not this Market's.
      if (rows.length < chosen.length) return err({ code: 'security.audit-entry-not-found' });
      const sign = direction === 'asc' ? 1 : -1;
      return ok(
        [...rows]
          .sort(
            (a, b) =>
              sign *
              (a.occurredAt.epochMilliseconds - b.occurredAt.epochMilliseconds ||
                (a.id < b.id ? -1 : 1)),
          )
          .map((row) => row.id),
      );
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  // No rows are no file: the admin keeps the code.
  if (read.value.length === 0) return err({ code: 'security.audit-entry-not-found' });
  const size = checkExportSize(read.value.length);
  return size.ok ? read : size;
}

type Cells = readonly ExportCell[];

const OPTIONAL_HEADERS: Readonly<Record<OptionalColumn, string>> = {
  changed: 'Changed',
  area: 'Area',
  module: 'Module',
  request: 'Request ID',
};

class FileRows {
  readonly #currency: string;
  /** Whether the admin holds a set of value keys: asked once for a file. */
  readonly #held = new Map<string, Promise<boolean | null>>();

  constructor(
    private readonly deps: AuditLogExportDependencies,
    private readonly context: CallContext,
    private readonly ids: readonly string[],
    private readonly columns: readonly OptionalColumn[],
  ) {
    this.#currency = deps.markets.get(context.market.marketId).defaultCurrency;
  }

  /** The header, then the rows: `first` is the chunk that is already read. */
  async *groups(first: readonly Cells[]): AsyncGenerator<readonly Cells[]> {
    yield [
      [
        'When (UTC)',
        'Who',
        'Done by',
        'Person ID',
        'Action',
        'On',
        'Record type',
        'Record ID',
        ...this.columns.map((column) => OPTIONAL_HEADERS[column]),
        'Before',
        'After',
        'Two-step code',
        'Action code',
        'ID in the log',
      ],
    ];
    yield first;
    for (let start = CHUNK; start < this.ids.length; start += CHUNK) {
      const rows = await this.chunk(start);
      // The download breaks off: a file that lost its names halfway must not look whole.
      if (rows === null) throw new Error(`${USE_CASE}: names unavailable`);
      yield rows;
    }
  }

  /** The rows from `start`; null when identity did not answer. */
  async chunk(start: number): Promise<readonly Cells[] | null> {
    const { deps, context } = this;
    const { market } = context;
    const wanted = this.ids.slice(start, start + CHUNK);
    if (wanted.length === 0) return [];
    const read = await deps.unitOfWork.run<readonly AuditLogRecord[], never>(
      market,
      async () => ok(await deps.log.records(market, wanted)),
      { readOnly: true },
    );
    if (!read.ok || read.value.length !== wanted.length) {
      throw new Error(`${USE_CASE}: the read failed`);
    }
    const records = read.value;
    const accounts = records.flatMap(({ actorId }) => (actorId === null ? [] : [actorId]));
    const [staff, targets] = await Promise.all([
      accounts.length === 0
        ? new Map<string, string>()
        : deps.names.namesIfAnswered(context, accounts),
      deps.targets.namesOf(context, records, NAMES_TIMEOUT_MS),
    ]);
    if (staff === null) return null;
    const rows: Cells[] = [];
    for (const row of records) {
      const fields = await this.#fields(row);
      if (fields === null) return null;
      rows.push(this.#cells(itemOf(deps, row, staff, targets), row, fields));
    }
    return rows;
  }

  /** The fields of a record as this admin may see them: the same rule as one record. Null: nobody could say. */
  async #fields(record: AuditLogRecord): Promise<readonly AuditFieldView[] | null> {
    const { deps, context } = this;
    const definition = deps.catalogue.get(record.action);
    let mayViewGuarded = false;
    if (hasGuardedValue(definition, record.targetId)) {
      const keys = auditValueKeysOf(record.action);
      const id = (keys ?? []).join(' ');
      const held = this.#held.get(id) ?? holds(deps, context, USE_CASE, keys);
      this.#held.set(id, held);
      const answer = await held;
      if (answer === null) return null;
      mayViewGuarded = answer;
    }
    return fieldsOfEntry(definition, deps.directory.kindsOf(record.action), record, mayViewGuarded);
  }

  #cells(item: AuditLogItem, record: AuditLogRecord, fields: readonly AuditFieldView[]): Cells {
    const { words } = this.deps;
    const { actor, target } = item;
    const optional: Readonly<Record<OptionalColumn, () => ExportCell>> = {
      changed: () => item.fields.map((name) => words.field.get(name) ?? name).join(', '),
      area: () => (item.area === null ? null : (words.area.get(item.area) ?? item.area)),
      module: () => words.module.get(item.module) ?? item.module,
      request: () => item.correlationId,
    };
    return [
      item.occurredAt.toString(),
      actor.name ?? words.actor.get(`${actor.kind}.name`) ?? actor.kind,
      words.actor.get(item.actingAs ? 'acting-as' : `${actor.kind}.note`) ?? actor.kind,
      actor.id,
      item.label,
      target.name,
      words.targetType.get(target.type) ?? target.type,
      target.id,
      ...this.columns.map((column) => optional[column]()),
      sideText(fields, 'before', this.#currency),
      sideText(fields, 'after', this.#currency),
      hasTwoStepProof(record.before, record.after) ? 'Yes' : 'No',
      item.action,
      item.id,
    ];
  }
}

/**
 * One side of a record, a line for each recorded field: `rateBps: 1200`. The name of the field in the
 * log and the value as it was recorded, because the name carries the unit; money is written as an
 * amount with its currency.
 */
function sideText(
  fields: readonly AuditFieldView[],
  side: 'before' | 'after',
  currency: string,
): string {
  /** The field that says what a number is: on this side, or else on the other one. */
  const beside = (name: string): unknown => {
    const field = fields.find((one) => one.name === name);
    const known = [field?.[side], field?.before, field?.after].find(
      (one) => one?.state === 'value',
    );
    return known?.state === 'value' ? known.value : undefined;
  };
  return fields
    .filter((field) => field[side].state !== 'absent')
    .map(
      (field) =>
        `${field.name}: ${valueText(field[side], isMinorUnits(field.name, beside) ? currency : null)}`,
    )
    .join('\n');
}

/**
 * Whether a whole number is minor units of the Market's currency (the panel's own rule is in
 * apps/admin/src/audit/audit-units.ts). `amount` as a whole number is a store credit limit, and only
 * the limits named `...-days` and `...-months` are no money.
 */
function isMinorUnits(name: string, beside: (name: string) => unknown): boolean {
  if (name === 'amount') {
    const setting = beside('setting');
    return typeof setting === 'string' && !/-(?:days|months)$/.test(setting);
  }
  return name === 'marginValue' ? beside('marginKind') === 'fixed' : name.endsWith('Minor');
}

function valueText(side: AuditFieldSide, currency: string | null): string {
  if (side.state === 'withheld') return '(your role cannot see this value)';
  if (side.state !== 'value') return '(never shown)';
  if (currency !== null && Number.isSafeInteger(side.value)) {
    return textOf({ amount: side.value, currency });
  }
  return textOf(side.value);
}

function textOf(value: unknown): string {
  if (value === null) return '(none)';
  if (Array.isArray(value)) return value.length === 0 ? '(none)' : value.map(textOf).join(', ');
  if (typeof value === 'string') {
    // A line break in a value must not look like the next field.
    return /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value) ? JSON.stringify(value) : value;
  }
  if (typeof value === 'object') {
    const { amount, currency } = value as { amount?: unknown; currency?: unknown };
    const minor = typeof amount === 'number' ? String(amount) : amount;
    if (
      typeof minor === 'string' &&
      /^-?\d+$/.test(minor) &&
      typeof currency === 'string' &&
      /^[A-Z]{3}$/.test(currency)
    ) {
      return `${decimalOf({ minor: BigInt(minor), currency })} ${currency}`;
    }
  }
  return JSON.stringify(value);
}
