import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  buildExportFile,
  checkExportSize,
  LIST_EXPORT_MAX_ROWS,
  parseExportColumns,
  parseExportFormat,
  type ExportCell,
  type ExportFile,
  type SheetWriter,
} from '../../../platform/list-export';
import {
  listPage,
  listQueryInvalid,
  MAX_LIST_PAGE,
  pageWindow,
  parseListQuery,
  type ListPage,
  type ListQueryFailure,
  type ListQuerySpec,
} from '../../../platform/list-query';
import { supportedLanguage } from '../domain/supported-languages';
import { allowsLanguage } from '../domain/translator-scope';
import {
  hasNewClaim,
  KEY_KINDS,
  SITE_KINDS,
  TRANSLATION_LIST_STATUSES,
  type KeyKind,
  type TranslationListStatus,
} from '../domain/translation';
import {
  TRANSLATION_EXPORT_COLUMNS,
  type AiDraftMarks,
  type TranslationExportColumn as ExportColumn,
  TRANSLATION_FILTER_KEYS,
  TRANSLATION_SORTS,
  TRANSLATION_VIEWS,
  type TranslationGroup,
  type TranslationSelector,
  type TranslationSort,
  type TranslationView,
  type TranslationViewCounts,
} from '../domain/translation-list';
import { adminAccountId } from './languages-flow';
import type { TranslationsDependencies } from './translations-dependencies';
import { viewTranslationCoverage, type TranslationsFailure } from './translations-flow';

// The Translations super list on the list query contract (language module build phase 7): rows
// are groups of keys that share an English text and a translation; the views carry counts; the
// list exports as CSV or XLSX. One language per request, named in the path. The database groups,
// counts, sorts and pages (plan of the twelve languages, 0.3): no request loads a whole language.

export interface TranslationListDependencies extends TranslationsDependencies {
  readonly sheetWriter: SheetWriter;
}

type ListFailure = TranslationsFailure;

export const TRANSLATION_LIST_SPEC: ListQuerySpec<TranslationSort> = {
  sorts: TRANSLATION_SORTS,
  defaultSort: 'area',
  defaultDirection: (sort) => (sort === 'area' || sort === 'english' ? 'asc' : 'desc'),
  defaultPageSize: 25,
  maxPageSize: 100,
  maxPage: MAX_LIST_PAGE,
};

const absent = (value: unknown): boolean => value === undefined || value === null || value === '';

const LIST_KEYS = new Set<string>([
  'view',
  'q',
  ...TRANSLATION_FILTER_KEYS,
  'sort',
  'direction',
  'paging',
  'page',
  'pageSize',
]);
const COUNT_KEYS = new Set<string>(['q', ...TRANSLATION_FILTER_KEYS]);
const EXPORT_KEYS = new Set<string>([...LIST_KEYS, 'format', 'columns', 'ids']);

function unknownKey(record: Readonly<Record<string, unknown>>, allowed: ReadonlySet<string>) {
  for (const key of Object.keys(record)) if (!allowed.has(key)) return key;
  return null;
}

const text = (value: unknown, path: string, max: number) => {
  if (absent(value)) return ok(null);
  if (typeof value !== 'string') return listQueryInvalid(path, 'type');
  return value.length > max ? listQueryInvalid(path, 'length') : ok(value);
};

/**
 * Reads the view, the search text and the filters of a request. The default view is the first
 * (To translate). Used by the list, its counts, its export and the saved filters of the list.
 */
export function parseTranslationSelector(
  record: Readonly<Record<string, unknown>>,
): Result<TranslationSelector, ListQueryFailure> {
  let view: TranslationView = 'to-translate';
  if (!absent(record['view'])) {
    const found = TRANSLATION_VIEWS.find((candidate) => candidate === record['view']);
    if (found === undefined) return listQueryInvalid('view', 'value');
    view = found;
  }
  const q = text(record['q'], 'q', 200);
  if (!q.ok) return q;
  const area = text(record['area'], 'area', 64);
  if (!area.ok) return area;
  let kind: KeyKind | null = null;
  if (!absent(record['kind'])) {
    const found = KEY_KINDS.find((candidate) => candidate === record['kind']);
    if (found === undefined) return listQueryInvalid('kind', 'value');
    kind = found;
  }
  let status: TranslationListStatus | null = null;
  if (!absent(record['status'])) {
    const found = TRANSLATION_LIST_STATUSES.find((candidate) => candidate === record['status']);
    if (found === undefined) return listQueryInvalid('status', 'value');
    status = found;
  }
  for (const flag of ['claim', 'placeholders', 'doubt', 'unedited'] as const) {
    if (!absent(record[flag]) && record[flag] !== 'yes') return listQueryInvalid(flag, 'value');
  }
  return ok({
    view,
    q: q.value === null || q.value.trim() === '' ? null : q.value.trim(),
    area: area.value,
    kind,
    status,
    claim: record['claim'] === 'yes',
    placeholders: record['placeholders'] === 'yes',
    doubt: record['doubt'] === 'yes',
    unedited: record['unedited'] === 'yes',
  });
}

function languageOf(
  deps: TranslationsDependencies,
  context: CallContext,
  language: unknown,
): string | null {
  const entry = supportedLanguage(language);
  if (entry === null || entry.code === deps.defaults.defaultLanguage(context.market)) return null;
  return entry.code;
}

/** Reads of the list, in one read-only unit; a failed read is an error, never a refusal. */
async function reading<T>(
  deps: TranslationsDependencies,
  context: CallContext,
  what: string,
  read: () => Promise<T>,
): Promise<T> {
  const result = await deps.unitOfWork.run<T, never>(context.market, async () => ok(await read()), {
    readOnly: true,
  });
  if (!result.ok) throw new Error(`languages.${what}: the read failed`);
  return result.value;
}

export interface TranslationGroupRowView {
  readonly id: string;
  readonly keys: readonly { readonly key: string; readonly version: number }[];
  readonly kind: KeyKind;
  readonly areas: readonly string[];
  readonly english: string;
  readonly status: TranslationListStatus;
  readonly text: string | null;
  readonly sensitive: boolean;
  readonly uses: number;
  readonly updatedAtMs: number | null;
  readonly mine: boolean;
  readonly approvableByYou: boolean;
  /** The marks of an AI draft that waits for its approver; null for every other text. */
  readonly aiDraft: AiDraftMarks | null;
  /** A panel text with a claim word that its English does not have: shown as a warning. */
  readonly newClaim: boolean;
  /** A specialist human translator still has to look at the text; it stops nothing. */
  readonly needsHumanReview: boolean;
}

export type TranslationGroupPage = ListPage<TranslationGroupRowView> & {
  readonly language: string;
  /** The count of every view over the rows the filters keep (the tabs). */
  readonly counts: TranslationViewCounts;
  /** The areas of every key, for the area filter. */
  readonly areas: readonly string[];
};

export type TranslationGroupListInput = Readonly<Record<string, unknown>> & {
  readonly language?: unknown;
};

function rowView(language: string, group: TranslationGroup): TranslationGroupRowView {
  return {
    id: group.id,
    keys: group.keys,
    kind: group.kind,
    areas: group.areas,
    english: group.english,
    status: group.status,
    text: group.text,
    sensitive: group.sensitive,
    uses: group.uses,
    updatedAtMs: group.updatedAtMs,
    mine: group.mine,
    approvableByYou: group.approvableByYou,
    aiDraft: group.aiDraft,
    newClaim: hasNewClaim({ ...group, language }),
    needsHumanReview: group.needsHumanReview,
  };
}

export async function listTranslationGroups(
  deps: TranslationsDependencies,
  context: CallContext,
  input: TranslationGroupListInput,
): Promise<Result<TranslationGroupPage, ListFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const record = input ?? {};
  const language = languageOf(deps, context, record['language']);
  if (language === null) return listQueryInvalid('language', 'value');
  const query = { ...record };
  delete (query as Record<string, unknown>)['language'];
  const stray = unknownKey(query, LIST_KEYS);
  if (stray !== null) return listQueryInvalid(stray, 'unknown');
  const paged = parseListQuery(query, TRANSLATION_LIST_SPEC);
  if (!paged.ok) return paged;
  const selector = parseTranslationSelector(query);
  if (!selector.ok) return selector;

  const access = await deps.translators.accessOf(context);
  if (!allowsLanguage(access, language)) return err({ code: 'access.denied' });
  const { kinds } = access;
  const { offset, limit } = pageWindow(paged.value);
  const { counts, groups, areas } = await reading(
    deps,
    context,
    'list-translation-groups',
    async () => {
      const [page, areas] = await Promise.all([
        deps.translations.listGroups(context.market, {
          language,
          viewer: adminId,
          kinds,
          selector: selector.value,
          sort: paged.value.sort,
          direction: paged.value.direction,
          offset,
          limit,
        }),
        deps.translations.areas(context.market, language, kinds),
      ]);
      return { ...page, areas };
    },
  );
  const page = listPage(
    groups.map((group) => rowView(language, group)),
    paged.value,
    counts[selector.value.view],
  );
  return ok({ ...page, language, counts, areas });
}

/** The counts of the views for the filters on show (the tabs follow them, not the page). */
export async function countTranslationGroups(
  deps: TranslationsDependencies,
  context: CallContext,
  input: TranslationGroupListInput,
): Promise<Result<{ readonly counts: TranslationViewCounts }, ListFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const record = input ?? {};
  const language = languageOf(deps, context, record['language']);
  if (language === null) return listQueryInvalid('language', 'value');
  const query = { ...record };
  delete (query as Record<string, unknown>)['language'];
  const stray = unknownKey(query, COUNT_KEYS);
  if (stray !== null) return listQueryInvalid(stray, 'unknown');
  const selector = parseTranslationSelector(query);
  if (!selector.ok) return selector;
  const access = await deps.translators.accessOf(context);
  if (!allowsLanguage(access, language)) return err({ code: 'access.denied' });
  const { kinds } = access;
  const { counts } = await reading(deps, context, 'count-translation-groups', () =>
    deps.translations.listGroups(context.market, {
      language,
      viewer: adminId,
      kinds,
      selector: selector.value,
      sort: 'area',
      direction: 'asc',
      offset: 0,
      limit: 0,
    }),
  );
  return ok({ counts });
}

// ---- the languages of the page -------------------------------------------------------------

export interface TranslatableLanguageView {
  readonly code: string;
  readonly englishName: string;
  readonly nativeName: string;
  readonly direction: 'ltr' | 'rtl';
  readonly state: 'draft' | 'published' | 'turned-off';
  /**
   * Whole percent of the active keys that are Reviewed: of the site, its mails and its pages, or, for
   * an account limited to some surfaces, of those surfaces.
   */
  readonly percent: number;
  /** How many texts the account may work on still need a specialist's look, in every place. */
  readonly humanReview: number;
}

/**
 * The languages the asking translator can work on: every language added to the Market except its
 * default, or those of them in the account's scope.
 * The page of a translator account (it holds the translation keys, not the language keys) reads
 * its choices here.
 */
export async function listTranslatableLanguages(
  deps: TranslationsDependencies,
  context: CallContext,
): Promise<Result<readonly TranslatableLanguageView[], ListFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const access = await deps.translators.accessOf(context);
  const defaultLanguage = deps.defaults.defaultLanguage(context.market);
  const added = await deps.unitOfWork.run<
    {
      readonly languages: readonly {
        readonly language: string;
        readonly state: TranslatableLanguageView['state'];
      }[];
      readonly humanReview: ReadonlyMap<string, number>;
    },
    never
  >(
    context.market,
    async () => {
      const [languages, humanReview] = await Promise.all([
        deps.languages.list(context.market),
        deps.translations.humanReviewCounts(context.market, access.kinds),
      ]);
      return ok({ languages, humanReview });
    },
    { readOnly: true },
  );
  if (!added.ok) throw new Error('languages.list-translatable-languages: the read failed');
  // A limited account sees how far its own part of a language is.
  const coverage = await viewTranslationCoverage(
    deps,
    context,
    access.languages === null ? SITE_KINDS : access.kinds,
  );
  const percentOf = new Map(
    (coverage.ok ? coverage.value : []).map((row) => [row.language, row.percent]),
  );
  const views: TranslatableLanguageView[] = [];
  for (const row of added.value.languages) {
    if (row.language === defaultLanguage || !allowsLanguage(access, row.language)) continue;
    const entry = supportedLanguage(row.language);
    if (entry === null) continue;
    views.push({
      code: entry.code,
      englishName: entry.englishName,
      nativeName: entry.nativeName,
      direction: entry.direction,
      state: row.state,
      percent: percentOf.get(entry.code) ?? 0,
      humanReview: added.value.humanReview.get(entry.code) ?? 0,
    });
  }
  return ok(views.sort((a, b) => a.code.localeCompare(b.code)));
}

// ---- export --------------------------------------------------------------------------------

const EXPORT_MAX_IDS = 200;

const STATUS_LABEL: Readonly<Record<TranslationListStatus, string>> = {
  missing: 'To translate',
  draft: 'Draft',
  reviewed: 'Done',
  'needs-approval': 'Needs second approval',
  changed: 'English changed',
  obsolete: 'No longer used',
};

/** The groups of an export as the async iterable the file builder reads. */
function asAsync<T>(source: Iterable<T>): AsyncIterable<T> {
  const iterator = source[Symbol.iterator]();
  return {
    [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve(iterator.next()) }),
  };
}

function* exportGroups(
  rows: readonly TranslationGroup[],
  columns: readonly ExportColumn[],
): Generator<readonly (readonly ExportCell[])[]> {
  yield [
    [
      'Area',
      'English',
      'Translation',
      'Uses',
      'Status',
      'Needs human review',
      ...columns.map((column) => (column === 'key' ? 'Keys' : 'Updated')),
    ],
  ];
  for (let start = 0; start < rows.length; start += 500) {
    yield rows
      .slice(start, start + 500)
      .map((group) => [
        group.areas.join(', '),
        group.english,
        group.text ?? '',
        group.uses,
        group.aiDraft === null ? STATUS_LABEL[group.status] : 'AI draft',
        group.needsHumanReview ? 'yes' : '',
        ...columns.map((column) =>
          column === 'key'
            ? group.keys.map((k) => k.key).join(' ')
            : group.updatedAtMs === null
              ? ''
              : Temporal.Instant.fromEpochMilliseconds(group.updatedAtMs).toString(),
        ),
      ]);
  }
}

/** The rows of the list (or the chosen row ids) as a CSV or XLSX file; no secrets, only texts. */
export async function exportTranslationGroups(
  deps: TranslationListDependencies,
  context: CallContext,
  input: TranslationGroupListInput,
): Promise<
  Result<
    ExportFile,
    | ListFailure
    | { readonly code: 'batch.too-large'; readonly max: number; readonly total?: number }
  >
> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const record = input ?? {};
  const language = languageOf(deps, context, record['language']);
  if (language === null) return listQueryInvalid('language', 'value');
  const query = { ...record };
  delete (query as Record<string, unknown>)['language'];
  const stray = unknownKey(query, EXPORT_KEYS);
  if (stray !== null) return listQueryInvalid(stray, 'unknown');
  const format = parseExportFormat(query['format']);
  if (!format.ok) return format;
  const columns = parseExportColumns(query['columns'], TRANSLATION_EXPORT_COLUMNS);
  if (!columns.ok) return columns;

  const access = await deps.translators.accessOf(context);
  if (!allowsLanguage(access, language)) return err({ code: 'access.denied' });
  const { kinds } = access;

  let rows: readonly TranslationGroup[];
  if (!absent(query['ids'])) {
    if (typeof query['ids'] !== 'string') return listQueryInvalid('ids', 'type');
    const ids = query['ids'].split(',');
    if (ids.length > EXPORT_MAX_IDS) {
      return err({ code: 'batch.too-large', max: EXPORT_MAX_IDS });
    }
    const wanted = new Set(ids);
    if (wanted.size !== ids.length) return listQueryInvalid('ids', 'duplicate');
    rows = await reading(deps, context, 'export-translation-groups', () =>
      deps.translations.groupsByIds(context.market, { language, viewer: adminId, kinds, ids }),
    );
    if (rows.length !== wanted.size) return err({ code: 'translations.key-not-found' });
  } else {
    const paged = parseListQuery(query, TRANSLATION_LIST_SPEC);
    if (!paged.ok) return paged;
    const selector = parseTranslationSelector(query);
    if (!selector.ok) return selector;
    const { counts, groups } = await reading(deps, context, 'export-translation-groups', () =>
      deps.translations.listGroups(context.market, {
        language,
        viewer: adminId,
        kinds,
        selector: selector.value,
        sort: paged.value.sort,
        direction: paged.value.direction,
        offset: 0,
        limit: LIST_EXPORT_MAX_ROWS,
      }),
    );
    const total = counts[selector.value.view];
    const size = checkExportSize(Math.min(total, LIST_EXPORT_MAX_ROWS + 1), total);
    if (!size.ok) return size;
    rows = groups;
  }
  return ok(
    buildExportFile({
      format: format.value,
      baseName: `translations-${language}`,
      sheetName: 'Translations',
      day: deps.clock.now().toString().slice(0, 10),
      groups: asAsync(exportGroups(rows, columns.value)),
      sheetWriter: deps.sheetWriter,
    }),
  );
}
