import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  buildExportFile,
  parseExportColumns,
  parseExportFormat,
  parseExportIds,
  type ExportCell,
  type ExportFile,
  type SheetWriter,
} from '../../../platform/list-export';
import {
  MAX_LIST_PAGE,
  listPage,
  pageWindow,
  parseListQuery,
  parseNamedInstantRange,
  type ListPage,
  type ListQuerySpec,
  type SortDirection,
} from '../../../platform/list-query';
import type { MailRecipient, MailTopic } from '../../../platform/mail/texts/mail-registry';
import type { FieldProblem, MailTextDependencies, MailTextFailure } from './mail-text-editing';
import {
  readMailTextSummaries,
  type MailTextListAttention,
  type MailTextSummary,
} from './mail-text-read-flow';

// The Emails super list (email texts plan PR 1.6): views with counts, one search box over the name, the
// subject and the words, filters, a sort, pages and an export. The rows are the registry of the code, about a
// hundred, with the few the Market has edited, so they are filtered, ordered and cut in memory. A read: nothing
// here changes a text.

export const MAIL_TEXT_VIEWS = [
  'all',
  'customers',
  'sellers',
  'admins',
  'agents',
  'edited',
  'attention',
] as const;
export type MailTextTab = (typeof MAIL_TEXT_VIEWS)[number];

export const MAIL_TEXT_SORTS = ['recipient', 'name', 'topic', 'subject', 'changed'] as const;
export type MailTextSort = (typeof MAIL_TEXT_SORTS)[number];

const RECIPIENTS: readonly MailRecipient[] = ['customer', 'seller', 'agent', 'admin', 'support'];
export const MAIL_TEXT_TOPICS: readonly MailTopic[] = [
  'order',
  'refund',
  'cart',
  'reviews',
  'offers',
  'points',
  'security',
  'account',
  'products',
  'certificates',
  'operations',
];
const TEXT_STATES = ['default', 'edited', 'draft'] as const;
const TRANSLATION_STATES = ['up-to-date', 'out-of-date', 'not-translated'] as const;

export const MAIL_TEXT_FILTER_KEYS = [
  'recipient',
  'topic',
  'text',
  'translation',
  'editor',
  'changedFrom',
  'changedTo',
] as const;
export const MAIL_TEXT_EXPORT_COLUMNS = [
  'recipient',
  'topic',
  'subject',
  'text',
  'attention',
  'changed',
] as const;
type ExportColumn = (typeof MAIL_TEXT_EXPORT_COLUMNS)[number];

/** The same cap as the selection of a page. */
export const MAIL_TEXT_EXPORT_MAX_IDS = 200;
const MAX_SEARCH = 120;

type Query = Readonly<Record<string, unknown>>;

const SELECTOR_KEYS: readonly string[] = ['view', 'q', ...MAIL_TEXT_FILTER_KEYS];
const LIST_KEYS = [...SELECTOR_KEYS, 'sort', 'direction', 'paging', 'page', 'pageSize'];
const EXPORT_KEYS = [...SELECTOR_KEYS, 'sort', 'direction', 'format', 'columns', 'ids'];

const LIST_SPEC: ListQuerySpec<MailTextSort> = {
  sorts: MAIL_TEXT_SORTS,
  defaultSort: 'recipient',
  defaultDirection: (sort) => (sort === 'changed' ? 'desc' : 'asc'),
  defaultPageSize: 25,
  maxPageSize: 100,
  maxPage: MAX_LIST_PAGE,
};

export interface MailTextListDependencies extends MailTextDependencies {
  readonly sheetWriter: SheetWriter;
}

export type MailTextListFailure =
  | MailTextFailure
  | { readonly code: 'batch.too-large'; readonly max: number; readonly total?: number }
  /** The file would leave out emails whose translation nobody can look at now. */
  | { readonly code: 'notifications.mail-text-translations-unknown' };

export interface MailTextSelector {
  readonly view: MailTextTab;
  readonly q: string | null;
  readonly recipient: MailRecipient | null;
  readonly topic: MailTopic | null;
  readonly text: (typeof TEXT_STATES)[number] | null;
  readonly translation: (typeof TRANSLATION_STATES)[number] | null;
  /** The account that made the last change. */
  readonly editor: string | null;
  readonly changedFrom: Temporal.Instant | null;
  readonly changedTo: Temporal.Instant | null;
}

const absent = (value: unknown): boolean => value === undefined || value === null || value === '';

/** What is wrong with the keys of a query: one that is not known, or one given twice. */
function strayKeys(query: Query, allowed: readonly string[]): readonly FieldProblem[] {
  return Object.keys(query)
    .filter((key) => !allowed.includes(key) || Array.isArray(query[key]))
    .slice(0, 10)
    .map((key) =>
      allowed.includes(key)
        ? { path: key, code: 'type' }
        : { path: key.slice(0, 64).replace(/\p{C}/gu, ' '), code: 'unknown-field' },
    );
}

/** The view, the search and the filters, as the list, its counts, its export and its saved filters read them. */
export function readMailTextSelector(query: Query, fields: FieldProblem[]): MailTextSelector {
  const oneOf = <T extends string>(path: string, values: readonly T[]): T | null => {
    if (absent(query[path])) return null;
    const found = values.find((value) => value === query[path]);
    if (found === undefined) fields.push({ path, code: 'value' });
    return found ?? null;
  };
  const { q, editor } = query;
  let search: string | null = null;
  if (!absent(q)) {
    if (typeof q !== 'string') fields.push({ path: 'q', code: 'type' });
    else if (Array.from(q.trim()).length > MAX_SEARCH) fields.push({ path: 'q', code: 'length' });
    else if (/\p{Cc}/u.test(q)) fields.push({ path: 'q', code: 'format' });
    else search = q.trim() === '' ? null : q.trim();
  }
  const by = typeof editor === 'string' ? parseId<'Account'>(editor) : null;
  if (!absent(editor) && by?.ok !== true) fields.push({ path: 'editor', code: 'format' });
  const changed = parseNamedInstantRange(query, 'changedFrom', 'changedTo');
  if (!changed.ok) fields.push(...changed.error.fields);
  return {
    view: oneOf('view', MAIL_TEXT_VIEWS) ?? 'all',
    q: search,
    recipient: oneOf('recipient', RECIPIENTS),
    topic: oneOf('topic', MAIL_TEXT_TOPICS),
    text: oneOf('text', TEXT_STATES),
    translation: oneOf('translation', TRANSLATION_STATES),
    editor: by?.ok === true ? by.value : null,
    changedFrom: changed.ok ? changed.value.from : null,
    changedTo: changed.ok ? changed.value.to : null,
  };
}

const inView: Readonly<Record<MailTextTab, (row: MailTextSummary) => boolean>> = {
  all: () => true,
  customers: ({ mail }) => mail.recipient === 'customer',
  sellers: ({ mail }) => mail.recipient === 'seller',
  // The contact form's mail goes to our own team too.
  admins: ({ mail }) => mail.recipient === 'admin' || mail.recipient === 'support',
  agents: ({ mail }) => mail.recipient === 'agent',
  edited: ({ isEdited }) => isEdited,
  attention: ({ attention }) => attention.length > 0,
};

function translationOf(row: MailTextSummary): MailTextSelector['translation'] {
  if (!row.isTranslated) return 'not-translated';
  if (row.outdatedLanguages === null) return null;
  return row.outdatedLanguages.length > 0 ? 'out-of-date' : 'up-to-date';
}

const isTranslationStateKnown = (rows: readonly MailTextSummary[]): boolean =>
  rows.every(({ outdatedLanguages }) => outdatedLanguages !== null);

/** The rows the search and the filters keep; the counts of the views follow these. */
function filtered(rows: readonly MailTextSummary[], s: MailTextSelector): MailTextSummary[] {
  const wanted = s.q?.toLowerCase() ?? null;
  const has = (row: MailTextSummary) =>
    wanted === null ||
    [row.mail.name, row.subject ?? '', row.words].some((text) =>
      text.toLowerCase().includes(wanted),
    );
  const hasText = (row: MailTextSummary) =>
    s.text === null || (s.text === 'draft' ? row.hasDraft : row.isEdited === (s.text === 'edited'));
  const isInRange = ({ changedAt }: MailTextSummary) =>
    (s.changedFrom === null && s.changedTo === null) ||
    (changedAt !== null &&
      (s.changedFrom === null || Temporal.Instant.compare(changedAt, s.changedFrom) >= 0) &&
      (s.changedTo === null || Temporal.Instant.compare(changedAt, s.changedTo) < 0));
  return rows.filter(
    (row) =>
      has(row) &&
      hasText(row) &&
      isInRange(row) &&
      (s.recipient === null || row.mail.recipient === s.recipient) &&
      (s.topic === null || row.mail.topic === s.topic) &&
      (s.translation === null || translationOf(row) === s.translation) &&
      (s.editor === null || row.changedBy === s.editor),
  );
}

/** Rows without a value of the sort come last in both directions; equal rows keep the order of the code. */
function ordered(
  rows: readonly MailTextSummary[],
  sort: MailTextSort,
  direction: SortDirection,
): MailTextSummary[] {
  const valueOf = (row: MailTextSummary): string | number | null => {
    switch (sort) {
      case 'recipient':
        return RECIPIENTS.indexOf(row.mail.recipient);
      case 'topic':
        return MAIL_TEXT_TOPICS.indexOf(row.mail.topic);
      case 'name':
        return row.mail.name;
      case 'subject':
        return row.subject;
      case 'changed':
        return row.changedAt?.epochMilliseconds ?? null;
    }
  };
  const sign = direction === 'asc' ? 1 : -1;
  return [...rows].sort((one, other) => {
    const [a, b] = [valueOf(one), valueOf(other)];
    if (a === null || b === null) return Number(a === null) - Number(b === null);
    return typeof a === 'number' && typeof b === 'number'
      ? sign * (a - b)
      : sign * String(a).localeCompare(String(b), 'en', { sensitivity: 'base' });
  });
}

/** An admin who made the last change of some email. */
export interface MailTextEditor {
  readonly id: string;
  readonly name: string;
}

export interface MailTextListView extends ListPage<MailTextSummary> {
  /** Off: nothing can be published. */
  readonly isEditingOn: boolean;
  /** False: `languages` did not answer, so a translation that is behind is missing from the list. */
  readonly isTranslationStateKnown: boolean;
  /** For the filter: whoever made the last change of any email, by name. */
  readonly editors: readonly MailTextEditor[];
}

function editorsOf(rows: readonly MailTextSummary[]): readonly MailTextEditor[] {
  const found = new Map<string, string>();
  for (const { changedBy, changedByName } of rows) {
    if (changedBy !== null && changedByName !== null) found.set(changedBy, changedByName);
  }
  return [...found]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en') || (a.id < b.id ? -1 : 1));
}

const refused = (fields: readonly FieldProblem[]) =>
  err({ code: 'validation.failed', fields } as const);

/** The page numbers of a query string are text; the list contract reads whole numbers. */
const numbered = (query: Query): Query =>
  Object.fromEntries(
    Object.entries(query).map(([key, value]) => [
      key,
      (key === 'page' || key === 'pageSize') && typeof value === 'string' && value !== ''
        ? /^\d{1,4}$/.test(value)
          ? Number(value)
          : -1
        : value,
    ]),
  );

/** One view and page of the emails. */
export async function listMailTexts(
  deps: MailTextDependencies,
  context: CallContext,
  query: Query,
): Promise<Result<MailTextListView, MailTextFailure>> {
  const fields = [...strayKeys(query, LIST_KEYS)];
  const selector = readMailTextSelector(query, fields);
  const paged = parseListQuery(numbered(query), LIST_SPEC);
  if (!paged.ok) return refused([...fields, ...paged.error.fields]);
  if (fields.length > 0) return refused(fields);
  const all = await readMailTextSummaries(deps, context);
  if (!all.ok) return all;
  const kept = filtered(all.value, selector).filter(inView[selector.view]);
  const { sort, direction } = paged.value;
  const { offset, limit } = pageWindow(paged.value);
  return ok({
    ...listPage(
      ordered(kept, sort, direction).slice(offset, offset + limit),
      paged.value,
      kept.length,
    ),
    isEditingOn: deps.policy.isMailTextEditingOn(context.market),
    isTranslationStateKnown: isTranslationStateKnown(all.value),
    editors: editorsOf(all.value),
  });
}

export type MailTextCounts = Readonly<Record<MailTextTab, number>>;

/** How many emails each view holds under the same search and filters. */
export async function countMailTexts(
  deps: MailTextDependencies,
  context: CallContext,
  query: Query,
): Promise<Result<MailTextCounts, MailTextFailure>> {
  const fields = [...strayKeys(query, ['q', ...MAIL_TEXT_FILTER_KEYS])];
  const selector = readMailTextSelector(query, fields);
  if (fields.length > 0) return refused(fields);
  const all = await readMailTextSummaries(deps, context, { withNames: false });
  if (!all.ok) return all;
  const kept = filtered(all.value, selector);
  return ok(
    Object.fromEntries(
      MAIL_TEXT_VIEWS.map((view) => [view, kept.filter(inView[view]).length]),
    ) as Record<MailTextTab, number>,
  );
}

const ATTENTION_LABELS: Readonly<Record<MailTextListAttention, string>> = {
  misfit: 'Edited text does not fit any more: the default is sent',
  'default-changed': 'Default text changed',
  'translation-outdated': 'Translation out of date',
};
const RECIPIENT_LABELS: Readonly<Record<MailRecipient, string>> = {
  customer: 'Customer',
  seller: 'Seller',
  agent: 'Agent',
  admin: 'Admin',
  support: 'Support team',
};
const HEADERS: Readonly<Record<ExportColumn, readonly string[]>> = {
  recipient: ['Sent to'],
  topic: ['Topic'],
  subject: ['Subject'],
  text: ['Text', 'Has draft'],
  attention: ['Needs attention'],
  changed: ['Last change (UTC)', 'Changed by'],
};

function cellsOf(column: ExportColumn, row: MailTextSummary): readonly ExportCell[] {
  switch (column) {
    case 'recipient':
      return [RECIPIENT_LABELS[row.mail.recipient]];
    case 'topic':
      return [`${row.mail.topic.slice(0, 1).toUpperCase()}${row.mail.topic.slice(1)}`];
    case 'subject':
      return [row.subject ?? ''];
    case 'text':
      return [row.isEdited ? 'Edited' : 'Default', row.hasDraft ? 'Yes' : 'No'];
    case 'attention':
      return [
        [
          ...row.attention.map((reason) => ATTENTION_LABELS[reason]),
          ...(row.outdatedLanguages === null ? ['Translation not checked'] : []),
        ].join('; '),
      ];
    case 'changed':
      return [row.changedAt?.toString() ?? '', row.changedByName ?? ''];
  }
}

/** The one group of an export, as the async iterable the file builder reads. */
async function* sheetOf(
  rows: readonly MailTextSummary[],
  columns: readonly ExportColumn[],
): AsyncGenerator<readonly (readonly ExportCell[])[]> {
  yield await Promise.resolve([
    ['Email ID', 'Email', 'Sent', ...columns.flatMap((column) => HEADERS[column])],
    ...rows.map((row) => [
      row.id,
      row.mail.name,
      row.sentWhen,
      ...columns.flatMap((column) => cellsOf(column, row)),
    ]),
  ]);
}

/**
 * The emails of the list as a file: the chosen `ids`, where one that is no email refuses the whole file, or
 * what the view, the search and the filters match, in the order of the list.
 */
export async function exportMailTexts(
  deps: MailTextListDependencies,
  context: CallContext,
  query: Query,
): Promise<Result<ExportFile, MailTextListFailure>> {
  const fields = [...strayKeys(query, EXPORT_KEYS)];
  const selector = readMailTextSelector(query, fields);
  const { ids: chosen, sort, direction } = query;
  const paged = parseListQuery({ sort, direction }, LIST_SPEC);
  if (!paged.ok) return refused([...fields, ...paged.error.fields]);
  if (fields.length > 0) return refused(fields);
  const format = parseExportFormat(query.format);
  if (!format.ok) return format;
  const columns = parseExportColumns(query.columns, MAIL_TEXT_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const all = await readMailTextSummaries(deps, context);
  if (!all.ok) return all;
  let rows: readonly MailTextSummary[];
  if (absent(chosen)) {
    const asksTranslations =
      selector.view === 'attention' ||
      selector.translation === 'out-of-date' ||
      selector.translation === 'up-to-date';
    if (asksTranslations && !isTranslationStateKnown(all.value)) {
      return err({ code: 'notifications.mail-text-translations-unknown' });
    }
    rows = filtered(all.value, selector).filter(inView[selector.view]);
  } else {
    const byId = new Map(all.value.map((row) => [row.id, row]));
    const ids = parseExportIds(String(chosen), MAIL_TEXT_EXPORT_MAX_IDS, (part) => part);
    if (!ids.ok) return ids;
    const found = ids.value.flatMap((id) => byId.get(id) ?? []);
    if (found.length !== ids.value.length) {
      return err({ code: 'notifications.mail-text-not-found' });
    }
    rows = found;
  }
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'emails',
      sheetName: 'Emails',
      day: deps.clock.now().toString().slice(0, 10),
      groups: sheetOf(ordered(rows, paged.value.sort, paged.value.direction), columns.value),
      sheetWriter: deps.sheetWriter,
    }),
  );
}
