import { err, ok, parseId, parsePlainText, Temporal } from '@mondapac/shared-kernel';
import type { Id, CallContext, Result } from '@mondapac/shared-kernel';
import { compileBlockedTerms } from '@mondapac/shared-kernel';
import { IMPORT_LIMITS, readImportFile } from '@mondapac/platform-import';
import type { FileRefusal, ImportFileParser } from '@mondapac/platform-import';
import {
  buildExportFile,
  parseExportColumns,
  parseExportFormat,
  type ExportCell,
  type ExportFile,
  type SheetWriter,
} from '../../../platform/list-export';
import {
  MAX_LIST_PAGE,
  listPage,
  listQueryInvalid,
  pageWindow,
  parseListQuery,
  type ListPage,
  type ListQueryFailure,
  type ListQuerySpec,
} from '../../../platform/list-query';
import {
  BlockedWordCategoryArchived,
  BlockedWordCategoryChanged,
  BlockedWordCategoryEdited,
  BlockedWordCategoryMade,
  BlockedWordCategoryRestored,
  ReviewsBlockedWordAdded,
  ReviewsBlockedWordRemoved,
} from '../domain/audit';
import {
  BLOCKED_WORD_EXPORT_COLUMNS,
  BLOCKED_WORD_SORTS,
  BLOCKED_WORD_VIEWS,
  inView,
  matchesFilters,
  sortBlockedWordRows,
  type BlockedWordListRow,
  type BlockedWordSelector,
  type BlockedWordSort,
  type BlockedWordView,
} from '../domain/blocked-word-list';
import {
  DEFAULT_BLOCKED_WORD_CATEGORY,
  type BlockedWordAction,
  type BlockedWordArea,
} from '../domain/blocked-words';
import { SETTINGS_CONTENT_STEP_UP } from '../contracts/step-up';
import {
  blockedWordLanguage,
  ensureStarterCategories,
  foldBlockedWord,
  markListChanged,
  MAX_WORDS_PER_ADD,
  MAX_WORDS_PER_LANGUAGE,
} from './blocked-words-list';
import type { BlockedWordsDependencies } from './reviews-blocked-words';
import type {
  BlockedWordCategoryRecord,
  BlockedWordRecord,
  BlockedWordRow,
} from './ports/blocked-word.repository';
import {
  adminAccountId,
  stepUpFailure,
  type FieldIssue,
  type SettingsFailure,
} from './settings-flow';

// The admin page Settings > Content > Blocked words (unified blocked words, phase 3; design
// sections 4 and 5): the Market's list as a super list per language, the words' add, import, export,
// removal and move, the categories and their actions per area, and a text test. The words are shown
// only to admins holding the Content view key; every change spends a fresh two-step code, is audited
// by row id and moves the list version. No log, event, audit row or error carries a word or a name.

export interface ContentWordsDependencies extends BlockedWordsDependencies {
  readonly sheetWriter: SheetWriter;
  readonly fileParser: ImportFileParser;
}

export type ContentWordsFailure =
  | SettingsFailure
  | { readonly code: 'blocked-words.category-not-found' }
  | { readonly code: 'blocked-words.category-not-empty' }
  | { readonly code: 'batch.too-large'; readonly max: number; readonly total?: number }
  | FileRefusal;

export const WORD_LIST_SPEC: ListQuerySpec<BlockedWordSort> = {
  sorts: BLOCKED_WORD_SORTS,
  defaultSort: 'word',
  defaultDirection: (sort) => (sort === 'added' ? 'desc' : 'asc'),
  defaultPageSize: 25,
  maxPageSize: 100,
  maxPage: MAX_LIST_PAGE,
};

/** Words one bulk action may name. */
export const MAX_BULK_WORDS = 200;
/** Categories one Market may have (archived ones included). */
export const MAX_CATEGORIES = 40;
const NOTE_MAX = 500;
const NAME_MAX = 64;
const TEST_TEXT_MAX = 5000;
const REPORT_ROWS = 200;

const absent = (value: unknown): boolean => value === undefined || value === null || value === '';
const AREAS: readonly BlockedWordArea[] = ['catalogue', 'reviews', 'assistant'];
const ACTIONS: readonly BlockedWordAction[] = ['refuse', 'hold', 'off'];

// ---- names ---------------------------------------------------------------------------------

/** The English name of a language code (the sheet name of an import file). */
export function englishLanguageName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** A category's name for a language: that language, else English, else any. */
export function categoryName(category: BlockedWordCategoryRecord, language = 'en'): string {
  return category.names[language] ?? category.names['en'] ?? Object.values(category.names)[0] ?? '';
}

// ---- reading the list ----------------------------------------------------------------------

const LIST_KEYS = new Set<string>([
  'language',
  'view',
  'q',
  'category',
  'source',
  'sort',
  'direction',
  'paging',
  'page',
  'pageSize',
]);
const COUNT_KEYS = new Set<string>(['language', 'q', 'category', 'source']);
const EXPORT_KEYS = new Set<string>([...LIST_KEYS, 'format', 'columns', 'ids']);

function unknownKey(record: Readonly<Record<string, unknown>>, allowed: ReadonlySet<string>) {
  for (const key of Object.keys(record)) if (!allowed.has(key)) return key;
  return null;
}

/** The view, search text and filters of a request (also the saved filters of the list). */
export function parseBlockedWordSelector(
  record: Readonly<Record<string, unknown>>,
): Result<BlockedWordSelector, ListQueryFailure> {
  let view: BlockedWordView = 'live';
  if (!absent(record['view'])) {
    const found = BLOCKED_WORD_VIEWS.find((candidate) => candidate === record['view']);
    if (found === undefined) return listQueryInvalid('view', 'value');
    view = found;
  }
  const q = record['q'];
  if (!absent(q) && (typeof q !== 'string' || q.length > 200))
    return listQueryInvalid('q', 'value');
  const category = record['category'];
  if (!absent(category) && (typeof category !== 'string' || !parseId(category).ok)) {
    return listQueryInvalid('category', 'format');
  }
  const source = record['source'];
  if (!absent(source) && source !== 'base' && source !== 'admin') {
    return listQueryInvalid('source', 'value');
  }
  return ok({
    view,
    q: typeof q === 'string' && q.trim() !== '' ? q.trim() : null,
    categoryId: typeof category === 'string' && category !== '' ? category : null,
    source: source === 'base' || source === 'admin' ? source : null,
  });
}

async function readAll(
  deps: Pick<ContentWordsDependencies, 'unitOfWork' | 'words'>,
  context: CallContext,
): Promise<{
  readonly rows: readonly BlockedWordRow[];
  readonly categories: readonly BlockedWordCategoryRecord[];
}> {
  const read = await deps.unitOfWork.run(
    context.market,
    async () => {
      // One after the other: the unit's queries share one connection.
      const rows = await deps.words.listAll(context.market);
      const categories = await deps.words.categories(context.market);
      return ok({ rows, categories });
    },
    { readOnly: true },
  );
  if (!read.ok) throw new Error('settings.content-blocked-words: the read failed');
  return read.value;
}

function listRow(
  row: BlockedWordRow,
  categories: ReadonlyMap<string, BlockedWordCategoryRecord>,
): BlockedWordListRow {
  const category = categories.get(row.categoryId);
  return {
    id: row.id,
    language: row.language,
    word: row.word,
    categoryId: row.categoryId,
    categoryName: category === undefined ? '' : categoryName(category),
    source: row.source,
    note: row.note,
    addedAtMs: row.addedAt.epochMilliseconds,
    removedAtMs: row.removedAt === null ? null : row.removedAt.epochMilliseconds,
  };
}

export interface BlockedWordRowView {
  readonly id: string;
  readonly word: string;
  readonly categoryId: string;
  readonly source: 'base' | 'admin';
  readonly note: string | null;
  readonly addedAt: string;
  readonly removedAt: string | null;
}

export interface BlockedWordLanguageView {
  readonly code: string;
  readonly englishName: string;
  readonly live: number;
}

export type BlockedWordPage = ListPage<BlockedWordRowView> & {
  readonly language: string;
  readonly counts: Readonly<Record<BlockedWordView, number>>;
  /** The live words of the language (the status line), and the most it may hold. */
  readonly live: number;
  readonly limit: number;
  /** Every language that has a word, live or removed. */
  readonly languages: readonly BlockedWordLanguageView[];
};

const asView = (row: BlockedWordListRow): BlockedWordRowView => ({
  id: row.id,
  word: row.word,
  categoryId: row.categoryId,
  source: row.source,
  note: row.note,
  addedAt: Temporal.Instant.fromEpochMilliseconds(row.addedAtMs).toString(),
  removedAt:
    row.removedAtMs === null
      ? null
      : Temporal.Instant.fromEpochMilliseconds(row.removedAtMs).toString(),
});

function languagesOf(rows: readonly BlockedWordRow[]): readonly BlockedWordLanguageView[] {
  const live = new Map<string, number>();
  for (const row of rows) {
    live.set(row.language, (live.get(row.language) ?? 0) + (row.removedAt === null ? 1 : 0));
  }
  return [...live.entries()]
    .map(([code, count]) => ({ code, englishName: englishLanguageName(code), live: count }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

function languageOf(value: unknown): string | null {
  return blockedWordLanguage(value);
}

function countsOf(rows: readonly BlockedWordListRow[]): Record<BlockedWordView, number> {
  return {
    live: rows.filter((row) => inView(row, 'live')).length,
    removed: rows.filter((row) => inView(row, 'removed')).length,
    all: rows.length,
  };
}

export async function listContentWords(
  deps: Pick<ContentWordsDependencies, 'unitOfWork' | 'words'>,
  context: CallContext,
  input: Readonly<Record<string, unknown>>,
): Promise<Result<BlockedWordPage, ContentWordsFailure>> {
  const record = input ?? {};
  const stray = unknownKey(record, LIST_KEYS);
  if (stray !== null) return listQueryInvalid(stray, 'unknown');
  const language = languageOf(record['language']);
  if (language === null) return listQueryInvalid('language', 'value');
  const query = { ...record };
  delete (query as Record<string, unknown>)['language'];
  const paged = parseListQuery(query, WORD_LIST_SPEC);
  if (!paged.ok) return paged;
  const selector = parseBlockedWordSelector(query);
  if (!selector.ok) return selector;

  const { rows, categories } = await readAll(deps, context);
  const byId = new Map(categories.map((category) => [category.id as string, category]));
  const inLanguage = rows
    .filter((row) => row.language === language)
    .map((row) => listRow(row, byId));
  const kept = inLanguage.filter((row) => matchesFilters(row, selector.value));
  const inTab = sortBlockedWordRows(
    kept.filter((row) => inView(row, selector.value.view)),
    paged.value.sort,
    paged.value.direction,
  );
  const { offset, limit } = pageWindow(paged.value);
  const page = listPage(inTab.slice(offset, offset + limit).map(asView), paged.value, inTab.length);
  return ok({
    ...page,
    language,
    counts: countsOf(kept),
    live: inLanguage.filter((row) => row.removedAtMs === null).length,
    limit: MAX_WORDS_PER_LANGUAGE,
    languages: languagesOf(rows),
  });
}

/** The counts of the views for the filters on show (the tabs follow them, not the page). */
export async function countContentWords(
  deps: Pick<ContentWordsDependencies, 'unitOfWork' | 'words'>,
  context: CallContext,
  input: Readonly<Record<string, unknown>>,
): Promise<
  Result<{ readonly counts: Readonly<Record<BlockedWordView, number>> }, ContentWordsFailure>
> {
  const record = input ?? {};
  const stray = unknownKey(record, COUNT_KEYS);
  if (stray !== null) return listQueryInvalid(stray, 'unknown');
  const language = languageOf(record['language']);
  if (language === null) return listQueryInvalid('language', 'value');
  const selector = parseBlockedWordSelector(record);
  if (!selector.ok) return selector;
  const { rows, categories } = await readAll(deps, context);
  const byId = new Map(categories.map((category) => [category.id as string, category]));
  const kept = rows
    .filter((row) => row.language === language)
    .map((row) => listRow(row, byId))
    .filter((row) => matchesFilters(row, selector.value));
  return ok({ counts: countsOf(kept) });
}

// ---- categories ----------------------------------------------------------------------------

export interface BlockedWordCategoryView {
  readonly id: string;
  readonly code: string | null;
  readonly names: Readonly<Record<string, string>>;
  readonly actions: Readonly<Record<BlockedWordArea, BlockedWordAction>>;
  readonly archived: boolean;
  readonly version: number;
  /** Live words in this category, every language. */
  readonly words: number;
}

export async function viewBlockedWordCategories(
  deps: Pick<ContentWordsDependencies, 'unitOfWork' | 'words'>,
  context: CallContext,
): Promise<Result<readonly BlockedWordCategoryView[], ContentWordsFailure>> {
  const { rows, categories } = await readAll(deps, context);
  return ok(
    categories.map((category) => ({
      id: category.id,
      code: category.code,
      names: category.names,
      actions: category.actions,
      archived: category.archived,
      version: category.version,
      words: rows.filter((row) => row.categoryId === category.id && row.removedAt === null).length,
    })),
  );
}

function readNames(value: unknown, fields: FieldIssue[]): Record<string, string> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fields.push({ path: 'names', code: 'type' });
    return null;
  }
  const names: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value)) {
    const language = blockedWordLanguage(key);
    const name = typeof raw === 'string' ? raw.normalize('NFKC').trim().replace(/\s+/g, ' ') : null;
    if (
      language === null ||
      name === null ||
      Array.from(name).length < 1 ||
      Array.from(name).length > NAME_MAX ||
      !parsePlainText(name).ok
    ) {
      fields.push({ path: `names.${key.slice(0, 8)}`, code: 'value' });
    } else names[language] = name;
  }
  if (Object.keys(names).length === 0) fields.push({ path: 'names', code: 'required' });
  if (Object.keys(names).length > 20) fields.push({ path: 'names', code: 'length' });
  return names;
}

function readActions(
  value: unknown,
  fields: FieldIssue[],
): Record<BlockedWordArea, BlockedWordAction> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fields.push({ path: 'actions', code: 'type' });
    return null;
  }
  const record = value as Record<string, unknown>;
  const out = {} as Record<BlockedWordArea, BlockedWordAction>;
  for (const area of AREAS) {
    const action = ACTIONS.find((candidate) => candidate === record[area]);
    if (action === undefined) fields.push({ path: `actions.${area}`, code: 'value' });
    else out[area] = action;
  }
  for (const key of Object.keys(record)) {
    if (!(AREAS as readonly string[]).includes(key))
      fields.push({ path: `actions.${key.slice(0, 16)}`, code: 'unknown-field' });
  }
  return fields.some((field) => field.path.startsWith('actions')) ? null : out;
}

const fold = (name: string): string => name.normalize('NFKC').toLowerCase();

function duplicateName(
  names: Readonly<Record<string, string>>,
  others: readonly BlockedWordCategoryRecord[],
): boolean {
  const mine = new Set(Object.values(names).map(fold));
  return others.some(
    (other) => !other.archived && Object.values(other.names).some((name) => mine.has(fold(name))),
  );
}

/** This server's snapshot follows a committed change; a failure leaves it to the next refresh. */
async function followChange(deps: ContentWordsDependencies, context: CallContext): Promise<void> {
  try {
    await deps.listChanged?.(context.market);
  } catch {
    // The periodic refresh reads the list again.
  }
}

export interface MakeCategoryInput {
  readonly names?: unknown;
  readonly actions?: unknown;
}

export async function makeBlockedWordCategory(
  deps: ContentWordsDependencies,
  context: CallContext,
  input: MakeCategoryInput,
): Promise<Result<BlockedWordCategoryView, ContentWordsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: FieldIssue[] = [];
  const names = readNames(input?.names, fields);
  const actions = readActions(input?.actions, fields);
  if (fields.length > 0 || names === null || actions === null) {
    return err({ code: 'validation.failed', fields });
  }
  const now = deps.clock.now();
  const id = deps.ids.next<'BlockedWordCategory'>();
  const result = await deps.unitOfWork.run<BlockedWordCategoryView, ContentWordsFailure>(
    context.market,
    async () => {
      await deps.settings.lockPage(context.market, 'reviews');
      const known = await ensureStarterCategories(deps, context.market, now);
      if (known.length >= MAX_CATEGORIES) {
        return err({
          code: 'validation.failed' as const,
          fields: [{ path: 'names', code: 'too-many' }],
        });
      }
      if (duplicateName(names, known)) {
        return err({
          code: 'validation.failed' as const,
          fields: [{ path: 'names', code: 'duplicate' }],
        });
      }
      const spent = await deps.stepUp.consume(context, SETTINGS_CONTENT_STEP_UP);
      if (!spent.ok) return err(stepUpFailure(spent.error));
      await deps.words.addCategory(context.market, { id, names, actions, at: now, by: adminId });
      await deps.audit.record(context, BlockedWordCategoryMade.entry(id, {}));
      await markListChanged(deps, context, now, 'category-changed');
      return ok({ id, code: null, names, actions, archived: false, version: 1, words: 0 });
    },
  );
  if (result.ok) await followChange(deps, context);
  return result;
}

export interface ChangeCategoryInput {
  readonly id?: unknown;
  readonly expectedVersion?: unknown;
  readonly names?: unknown;
  readonly actions?: unknown;
  readonly archived?: unknown;
}

/** Changes a category's names and actions, and archives or restores it (archive only when empty). */
export async function changeBlockedWordCategory(
  deps: ContentWordsDependencies,
  context: CallContext,
  input: ChangeCategoryInput,
): Promise<Result<BlockedWordCategoryView, ContentWordsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: FieldIssue[] = [];
  const parsedId = typeof input?.id === 'string' ? parseId<'BlockedWordCategory'>(input.id) : null;
  if (parsedId === null || !parsedId.ok) fields.push({ path: 'id', code: 'format' });
  const expected = input?.expectedVersion;
  if (typeof expected !== 'number' || !Number.isInteger(expected) || expected < 1) {
    fields.push({ path: 'expectedVersion', code: 'value' });
  }
  const names = readNames(input?.names, fields);
  const actions = readActions(input?.actions, fields);
  if (typeof input?.archived !== 'boolean') fields.push({ path: 'archived', code: 'type' });
  if (
    fields.length > 0 ||
    parsedId === null ||
    !parsedId.ok ||
    names === null ||
    actions === null ||
    typeof expected !== 'number' ||
    typeof input.archived !== 'boolean'
  ) {
    return err({ code: 'validation.failed', fields });
  }
  const categoryId = parsedId.value;
  const archived = input.archived;
  const now = deps.clock.now();
  const result = await deps.unitOfWork.run<BlockedWordCategoryView, ContentWordsFailure>(
    context.market,
    async () => {
      await deps.settings.lockPage(context.market, 'reviews');
      const all = await deps.words.categories(context.market);
      const current = all.find((row) => row.id === categoryId);
      if (current === undefined) return err({ code: 'blocked-words.category-not-found' as const });
      if (current.version !== expected) return err({ code: 'settings.conflict' as const });
      const live = (await deps.words.listLive(context.market)).filter(
        (row) => row.categoryId === categoryId,
      ).length;
      if (archived && !current.archived && live > 0) {
        return err({ code: 'blocked-words.category-not-empty' as const });
      }
      if (archived && !current.archived && all.filter((row) => !row.archived).length <= 1) {
        return err({ code: 'blocked-words.category-not-empty' as const });
      }
      const others = all.filter((row) => row.id !== categoryId);
      if (!archived && duplicateName(names, others)) {
        return err({
          code: 'validation.failed' as const,
          fields: [{ path: 'names', code: 'duplicate' }],
        });
      }
      const same =
        current.archived === archived &&
        JSON.stringify(current.names) === JSON.stringify(names) &&
        AREAS.every((area) => current.actions[area] === actions[area]);
      const view: BlockedWordCategoryView = {
        id: current.id,
        code: current.code,
        names,
        actions,
        archived,
        version: same ? current.version : current.version + 1,
        words: live,
      };
      if (same) return ok(view);
      const spent = await deps.stepUp.consume(context, SETTINGS_CONTENT_STEP_UP);
      if (!spent.ok) return err(stepUpFailure(spent.error));
      const changed = await deps.words.changeCategory(
        context.market,
        categoryId,
        expected,
        { names, actions, archived },
        now,
        adminId,
      );
      if (!changed) return err({ code: 'settings.conflict' as const });
      if (archived !== current.archived) {
        await deps.audit.record(
          context,
          (archived ? BlockedWordCategoryArchived : BlockedWordCategoryRestored).entry(
            categoryId,
            {},
          ),
        );
      }
      if (
        JSON.stringify(current.names) !== JSON.stringify(names) ||
        AREAS.some((area) => current.actions[area] !== actions[area])
      ) {
        await deps.audit.record(
          context,
          BlockedWordCategoryEdited.entry(categoryId, { after: { version: current.version + 1 } }),
        );
      }
      await markListChanged(deps, context, now, 'category-changed');
      return ok(view);
    },
  );
  if (result.ok) await followChange(deps, context);
  return result;
}

// ---- adding, removing and moving words -----------------------------------------------------

function readIds(value: unknown, fields: FieldIssue[]): Id<'ReviewsBlockedWord'>[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_BULK_WORDS) {
    fields.push({ path: 'ids', code: 'length' });
    return null;
  }
  const ids: Id<'ReviewsBlockedWord'>[] = [];
  for (const item of value) {
    const parsed = typeof item === 'string' ? parseId<'ReviewsBlockedWord'>(item) : null;
    if (parsed === null || !parsed.ok) {
      fields.push({ path: 'ids', code: 'format' });
      return null;
    }
    if (!ids.includes(parsed.value)) ids.push(parsed.value);
  }
  return ids;
}

function readNote(value: unknown, fields: FieldIssue[]): string | null {
  if (absent(value)) return null;
  const note = typeof value === 'string' ? value.normalize('NFKC').trim() : null;
  if (note === null || Array.from(note).length > NOTE_MAX || !parsePlainText(note).ok) {
    fields.push({ path: 'note', code: 'value' });
    return null;
  }
  return note === '' ? null : note;
}

export interface AddContentWordsInput {
  readonly language?: unknown;
  readonly categoryId?: unknown;
  readonly note?: unknown;
  readonly words?: unknown;
}

export interface AddedContentWords {
  readonly added: readonly BlockedWordRowView[];
  readonly alreadyListed: number;
}

export async function addContentWords(
  deps: ContentWordsDependencies,
  context: CallContext,
  input: AddContentWordsInput,
): Promise<Result<AddedContentWords, ContentWordsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: FieldIssue[] = [];
  const language = languageOf(input?.language);
  if (language === null) fields.push({ path: 'language', code: 'value' });
  const parsedCategory =
    typeof input?.categoryId === 'string' ? parseId<'BlockedWordCategory'>(input.categoryId) : null;
  if (parsedCategory === null || !parsedCategory.ok)
    fields.push({ path: 'categoryId', code: 'format' });
  const note = readNote(input?.note, fields);
  const raw = input?.words;
  const words: string[] = [];
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_WORDS_PER_ADD) {
    fields.push({ path: 'words', code: 'length' });
  } else {
    raw.forEach((item: unknown, index) => {
      const word = foldBlockedWord(item);
      if (word === null) fields.push({ path: `words.${index}`, code: 'value' });
      else if (!words.includes(word)) words.push(word);
    });
  }
  if (fields.length > 0 || language === null || parsedCategory === null || !parsedCategory.ok) {
    return err({ code: 'validation.failed', fields });
  }
  const categoryId = parsedCategory.value;
  const now = deps.clock.now();
  const result = await deps.unitOfWork.run<AddedContentWords, ContentWordsFailure>(
    context.market,
    async () => {
      await deps.settings.lockPage(context.market, 'reviews');
      const categories = await ensureStarterCategories(deps, context.market, now);
      const category = categories.find((row) => row.id === categoryId);
      if (category === undefined) return err({ code: 'blocked-words.category-not-found' as const });
      if (category.archived) {
        return err({
          code: 'validation.failed' as const,
          fields: [{ path: 'categoryId', code: 'archived' }],
        });
      }
      const live = (await deps.words.listLive(context.market)).filter(
        (row) => row.language === language,
      );
      const fresh = words.filter((word) => !live.some((row) => row.word === word));
      if (live.length + fresh.length > MAX_WORDS_PER_LANGUAGE) {
        return err({
          code: 'validation.failed' as const,
          fields: [{ path: 'words', code: 'too-many' }],
        });
      }
      if (fresh.length === 0) return ok({ added: [], alreadyListed: words.length });
      const spent = await deps.stepUp.consume(context, SETTINGS_CONTENT_STEP_UP);
      if (!spent.ok) return err(stepUpFailure(spent.error));
      const added: BlockedWordRowView[] = [];
      for (const word of fresh) {
        const record: BlockedWordRecord = {
          id: deps.ids.next<'ReviewsBlockedWord'>(),
          language,
          word,
          categoryId,
          source: 'admin',
          note,
          addedAt: now,
          addedBy: adminId,
        };
        if (!(await deps.words.addIfAbsent(context.market, record))) continue;
        await deps.audit.record(context, ReviewsBlockedWordAdded.entry(record.id, {}));
        added.push(asView(listRow({ ...record, removedAt: null }, new Map())));
      }
      if (added.length > 0) await markListChanged(deps, context, now, 'words-added');
      return ok({ added, alreadyListed: words.length - added.length });
    },
  );
  if (result.ok && result.value.added.length > 0) await followChange(deps, context);
  return result;
}

/** Removes live words (the rest of `ids` are ignored); the proof is spent only when one goes. */
export async function removeContentWords(
  deps: ContentWordsDependencies,
  context: CallContext,
  input: { readonly ids?: unknown },
): Promise<Result<{ readonly removed: number }, ContentWordsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: FieldIssue[] = [];
  const ids = readIds(input?.ids, fields);
  if (ids === null) return err({ code: 'validation.failed', fields });
  const now = deps.clock.now();
  const result = await deps.unitOfWork.run<{ readonly removed: number }, ContentWordsFailure>(
    context.market,
    async () => {
      await deps.settings.lockPage(context.market, 'reviews');
      const live = await deps.words.listLive(context.market);
      const present = ids.filter((id) => live.some((row) => row.id === id));
      if (present.length === 0) return ok({ removed: 0 });
      const spent = await deps.stepUp.consume(context, SETTINGS_CONTENT_STEP_UP);
      if (!spent.ok) return err(stepUpFailure(spent.error));
      const removed = await deps.words.removeMany(context.market, present, now, adminId);
      for (const id of removed)
        await deps.audit.record(context, ReviewsBlockedWordRemoved.entry(id, {}));
      if (removed.length > 0) await markListChanged(deps, context, now, 'word-removed');
      return ok({ removed: removed.length });
    },
  );
  if (result.ok && result.value.removed > 0) await followChange(deps, context);
  return result;
}

/** Moves live words to another category (words already there are left). */
export async function moveContentWords(
  deps: ContentWordsDependencies,
  context: CallContext,
  input: { readonly ids?: unknown; readonly categoryId?: unknown },
): Promise<Result<{ readonly moved: number }, ContentWordsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: FieldIssue[] = [];
  const ids = readIds(input?.ids, fields);
  const parsedCategory =
    typeof input?.categoryId === 'string' ? parseId<'BlockedWordCategory'>(input.categoryId) : null;
  if (parsedCategory === null || !parsedCategory.ok)
    fields.push({ path: 'categoryId', code: 'format' });
  if (ids === null || parsedCategory === null || !parsedCategory.ok) {
    return err({ code: 'validation.failed', fields });
  }
  const categoryId = parsedCategory.value;
  const now = deps.clock.now();
  const result = await deps.unitOfWork.run<{ readonly moved: number }, ContentWordsFailure>(
    context.market,
    async () => {
      await deps.settings.lockPage(context.market, 'reviews');
      const category = (await deps.words.categories(context.market)).find(
        (row) => row.id === categoryId,
      );
      if (category === undefined) return err({ code: 'blocked-words.category-not-found' as const });
      if (category.archived) {
        return err({
          code: 'validation.failed' as const,
          fields: [{ path: 'categoryId', code: 'archived' }],
        });
      }
      const live = await deps.words.listLive(context.market);
      const toMove = ids.filter((id) =>
        live.some((row) => row.id === id && row.categoryId !== categoryId),
      );
      if (toMove.length === 0) return ok({ moved: 0 });
      const spent = await deps.stepUp.consume(context, SETTINGS_CONTENT_STEP_UP);
      if (!spent.ok) return err(stepUpFailure(spent.error));
      const moved = await deps.words.moveMany(context.market, toMove, categoryId);
      for (const id of moved)
        await deps.audit.record(context, BlockedWordCategoryChanged.entry(id, {}));
      if (moved.length > 0) await markListChanged(deps, context, now, 'words-moved');
      return ok({ moved: moved.length });
    },
  );
  if (result.ok && result.value.moved > 0) await followChange(deps, context);
  return result;
}

// ---- test a text ---------------------------------------------------------------------------

export type TestOutcome = 'clear' | 'hold' | 'refuse';

export interface TestTextResult {
  /** What the text does in each area: the strictest action among the words it holds. */
  readonly outcome: Readonly<Record<BlockedWordArea, TestOutcome>>;
  /** The live words the text holds, with their category (the caller holds the view key). */
  readonly hits: readonly {
    readonly id: string;
    readonly language: string;
    readonly word: string;
    readonly categoryId: string;
  }[];
}

/** Which words of the live list a text holds, and what that does in each area. Reads only. */
export async function testBlockedText(
  deps: Pick<ContentWordsDependencies, 'unitOfWork' | 'words'>,
  context: CallContext,
  input: { readonly text?: unknown },
): Promise<Result<TestTextResult, ContentWordsFailure>> {
  const text = input?.text;
  if (typeof text !== 'string' || text.trim() === '' || text.length > TEST_TEXT_MAX) {
    return err({
      code: 'validation.failed',
      fields: [{ path: 'text', code: text === undefined ? 'required' : 'length' }],
    });
  }
  const { rows, categories } = await readAll(deps, context);
  const byId = new Map(categories.map((category) => [category.id as string, category]));
  const live = rows.filter((row) => row.removedAt === null);
  const matcher = compileBlockedTerms(live.map((row) => row.word));
  const hits = matcher.hits(text).map((index) => live[index]!);
  const outcome: Record<BlockedWordArea, TestOutcome> = {
    catalogue: 'clear',
    reviews: 'clear',
    assistant: 'clear',
  };
  for (const hit of hits) {
    const category = byId.get(hit.categoryId);
    for (const area of AREAS) {
      const action = category?.actions[area] ?? 'refuse';
      if (action === 'refuse') outcome[area] = 'refuse';
      else if (action === 'hold' && outcome[area] === 'clear') outcome[area] = 'hold';
    }
  }
  return ok({
    outcome,
    hits: hits.map((row) => ({
      id: row.id,
      language: row.language,
      word: row.word,
      categoryId: row.categoryId,
    })),
  });
}

// ---- export --------------------------------------------------------------------------------

function asAsync<T>(source: Iterable<T>): AsyncIterable<T> {
  const iterator = source[Symbol.iterator]();
  return {
    [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve(iterator.next()) }),
  };
}

const COLUMN_HEAD: Readonly<Record<(typeof BLOCKED_WORD_EXPORT_COLUMNS)[number], string>> = {
  note: 'Note',
  source: 'Source',
  added: 'Added',
  removed: 'Removed',
};

/**
 * The words of one language (its sheet is named by the language's English name, with the columns
 * Word, Category and Note an import reads back) or of every language (`language=all`, one sheet
 * with a Language column), as the list shows them or the chosen ids.
 */
export async function exportContentWords(
  deps: ContentWordsDependencies,
  context: CallContext,
  input: Readonly<Record<string, unknown>>,
): Promise<Result<ExportFile, ContentWordsFailure>> {
  const record = input ?? {};
  const stray = unknownKey(record, EXPORT_KEYS);
  if (stray !== null) return listQueryInvalid(stray, 'unknown');
  const all = record['language'] === 'all';
  const language = all ? null : languageOf(record['language']);
  if (!all && language === null) return listQueryInvalid('language', 'value');
  const format = parseExportFormat(record['format']);
  if (!format.ok) return format;
  const columns = parseExportColumns(record['columns'], BLOCKED_WORD_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const query = { ...record };
  delete (query as Record<string, unknown>)['language'];
  const selector = parseBlockedWordSelector(query);
  if (!selector.ok) return selector;
  const paged = parseListQuery(query, WORD_LIST_SPEC);
  if (!paged.ok) return paged;

  const { rows, categories } = await readAll(deps, context);
  const byId = new Map(categories.map((category) => [category.id as string, category]));
  let chosen = rows
    .filter((row) => all || row.language === language)
    .map((row) => ({ row, view: listRow(row, byId) }));
  if (!absent(record['ids'])) {
    if (typeof record['ids'] !== 'string') return listQueryInvalid('ids', 'type');
    const ids = record['ids'].split(',');
    if (ids.length > MAX_BULK_WORDS) return err({ code: 'batch.too-large', max: MAX_BULK_WORDS });
    const wanted = new Set(ids);
    if (wanted.size !== ids.length) return listQueryInvalid('ids', 'duplicate');
    chosen = chosen.filter((entry) => wanted.has(entry.row.id));
  } else {
    chosen = chosen.filter(
      (entry) =>
        matchesFilters(entry.view, selector.value) && inView(entry.view, selector.value.view),
    );
    const order = sortBlockedWordRows(
      chosen.map((entry) => entry.view),
      paged.value.sort,
      paged.value.direction,
    );
    const position = new Map(order.map((entry, index) => [entry.id, index]));
    chosen = [...chosen].sort((a, b) => position.get(a.row.id)! - position.get(b.row.id)!);
  }
  const optional = columns.value;
  const cells = (entry: { row: BlockedWordRow }): ExportCell[] => {
    const category = byId.get(entry.row.categoryId);
    return [
      ...(all ? [entry.row.language] : []),
      entry.row.word,
      category === undefined ? '' : categoryName(category),
      ...optional.map((column) =>
        column === 'note'
          ? (entry.row.note ?? '')
          : column === 'source'
            ? entry.row.source
            : column === 'added'
              ? entry.row.addedAt.toString()
              : entry.row.removedAt === null
                ? ''
                : entry.row.removedAt.toString(),
      ),
    ];
  };
  // Word, Category, Note lead a single language's file, so the file is also an import file.
  const head = [
    ...(all ? ['Language'] : []),
    'Word',
    'Category',
    ...optional.map((column) => COLUMN_HEAD[column]),
  ];
  const groups = asAsync([[head], chosen.map(cells)]);
  return ok(
    buildExportFile({
      format: format.value,
      baseName: all ? 'blocked-words-all-languages' : `blocked-words-${language}`,
      sheetName: all ? 'All languages' : englishLanguageName(language!),
      day: deps.clock.now().toString().slice(0, 10),
      groups,
      sheetWriter: deps.sheetWriter,
    }),
  );
}

// ---- import --------------------------------------------------------------------------------

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
/**
 * A word list is small: the file is at most 45,000 bytes (60,000 base64 characters), so the body
 * stays under the API's default JSON limit and the route needs no larger body parser.
 */
export const MAX_IMPORT_FILE_BYTES = 45_000;
const MAX_IMPORT_BASE64_LENGTH = 60_000;

export interface ImportContentWordsInput {
  readonly language?: unknown;
  readonly data?: unknown;
  /** The category of a row with none in the file; the starter Profanity when absent. */
  readonly categoryId?: unknown;
  readonly dryRun?: unknown;
}

export interface ImportContentWordsReport {
  readonly dryRun: boolean;
  readonly rowsRead: number;
  readonly toAdd: number;
  readonly added: number;
  readonly alreadyListed: number;
  readonly refused: number;
  /** The first refused rows: row number and reason, never a word. */
  readonly refusedRows: readonly { readonly row: number; readonly reason: string }[];
}

function columnIndex(header: readonly string[], name: string): number {
  return header.findIndex((cell) => cell.trim().toLowerCase() === name);
}

/**
 * Reads the language's sheet (named by its English name: Word, then optional Category and Note) and
 * adds the words the list lacks, or only checks them (`dryRun`). A row is refused for a bad word, a
 * word repeated in the file, a category it cannot find, a bad note, or the language's 500-word limit.
 */
export async function importContentWords(
  deps: ContentWordsDependencies,
  context: CallContext,
  input: ImportContentWordsInput,
): Promise<Result<ImportContentWordsReport, ContentWordsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: FieldIssue[] = [];
  const language = languageOf(input?.language);
  if (language === null) fields.push({ path: 'language', code: 'value' });
  if (input?.dryRun !== undefined && typeof input.dryRun !== 'boolean')
    fields.push({ path: 'dryRun', code: 'type' });
  const chosen = absent(input?.categoryId)
    ? null
    : typeof input.categoryId === 'string'
      ? parseId<'BlockedWordCategory'>(input.categoryId)
      : null;
  if (!absent(input?.categoryId) && (chosen === null || !chosen.ok))
    fields.push({ path: 'categoryId', code: 'format' });
  const data = input?.data;
  if (typeof data !== 'string' || data.length === 0)
    fields.push({ path: 'data', code: 'required' });
  else if (data.length > MAX_IMPORT_BASE64_LENGTH)
    return err({ code: 'file.too-large', maxBytes: MAX_IMPORT_FILE_BYTES });
  else if (data.length % 4 !== 0 || !BASE64.test(data))
    fields.push({ path: 'data', code: 'format' });
  if (fields.length > 0 || language === null || typeof data !== 'string') {
    return err({ code: 'validation.failed', fields });
  }
  const dryRun = input.dryRun === true;

  const table = await readImportFile(
    Buffer.from(data, 'base64'),
    IMPORT_LIMITS,
    [deps.fileParser],
    {
      sheet: englishLanguageName(language),
    },
  );
  if (!table.ok) return table;
  const wordColumn = columnIndex(table.value.header, 'word');
  if (wordColumn < 0)
    return err({
      code: 'validation.failed',
      fields: [{ path: 'file', code: 'word-column-missing' }],
    });
  const categoryColumn = columnIndex(table.value.header, 'category');
  const noteColumn = columnIndex(table.value.header, 'note');

  const now = deps.clock.now();
  const result = await deps.unitOfWork.run<ImportContentWordsReport, ContentWordsFailure>(
    context.market,
    async () => {
      await deps.settings.lockPage(context.market, 'reviews');
      const categories = await ensureStarterCategories(deps, context.market, now);
      const active = categories.filter((row) => !row.archived);
      const fallback =
        chosen !== null && chosen.ok
          ? active.find((row) => row.id === chosen.value)
          : (active.find((row) => row.code === DEFAULT_BLOCKED_WORD_CATEGORY) ?? active[0]);
      if (fallback === undefined) return err({ code: 'blocked-words.category-not-found' as const });
      const findCategory = (cell: string): BlockedWordCategoryRecord | undefined => {
        const wanted = fold(cell.trim());
        return active.find(
          (row) =>
            row.code === wanted || Object.values(row.names).some((name) => fold(name) === wanted),
        );
      };
      const live = (await deps.words.listLive(context.market)).filter(
        (row) => row.language === language,
      );
      const known = new Set(live.map((row) => row.word));
      const seen = new Set<string>();
      let room = MAX_WORDS_PER_LANGUAGE - live.length;
      const refusedRows: { row: number; reason: string }[] = [];
      let refused = 0;
      let alreadyListed = 0;
      const toAdd: { word: string; categoryId: Id<'BlockedWordCategory'>; note: string | null }[] =
        [];
      const refuse = (row: number, reason: string): void => {
        refused += 1;
        if (refusedRows.length < REPORT_ROWS) refusedRows.push({ row, reason });
      };
      for (const row of table.value.rows) {
        const word = foldBlockedWord(row.cells[wordColumn] ?? '');
        if (word === null) {
          refuse(row.rowNumber, 'word');
          continue;
        }
        if (seen.has(word)) {
          refuse(row.rowNumber, 'repeated-in-file');
          continue;
        }
        seen.add(word);
        if (known.has(word)) {
          alreadyListed += 1;
          continue;
        }
        const cell = categoryColumn < 0 ? '' : (row.cells[categoryColumn] ?? '').trim();
        const category = cell === '' ? fallback : findCategory(cell);
        if (category === undefined) {
          refuse(row.rowNumber, 'category');
          continue;
        }
        const noteFields: FieldIssue[] = [];
        const note = readNote(noteColumn < 0 ? '' : (row.cells[noteColumn] ?? ''), noteFields);
        if (noteFields.length > 0) {
          refuse(row.rowNumber, 'note');
          continue;
        }
        if (room <= 0) {
          refuse(row.rowNumber, 'limit');
          continue;
        }
        room -= 1;
        toAdd.push({ word, categoryId: category.id, note });
      }
      const report = (added: number): ImportContentWordsReport => ({
        dryRun,
        rowsRead: table.value.rows.length,
        toAdd: toAdd.length,
        added,
        alreadyListed,
        refused,
        refusedRows,
      });
      if (dryRun || toAdd.length === 0) return ok(report(0));
      const spent = await deps.stepUp.consume(context, SETTINGS_CONTENT_STEP_UP);
      if (!spent.ok) return err(stepUpFailure(spent.error));
      let added = 0;
      for (const item of toAdd) {
        const record: BlockedWordRecord = {
          id: deps.ids.next<'ReviewsBlockedWord'>(),
          language,
          word: item.word,
          categoryId: item.categoryId,
          source: 'admin',
          note: item.note,
          addedAt: now,
          addedBy: adminId,
        };
        if (!(await deps.words.addIfAbsent(context.market, record))) continue;
        await deps.audit.record(context, ReviewsBlockedWordAdded.entry(record.id, {}));
        added += 1;
      }
      if (added > 0) await markListChanged(deps, context, now, 'words-added');
      return ok(report(added));
    },
  );
  if (result.ok && result.value.added > 0) await followChange(deps, context);
  return result;
}
