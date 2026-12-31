import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { areaOf, fingerprintOf, KEY_PATTERN } from '@mondapac/translation-kit';
import { TranslationApproved, TranslationSaved } from '../domain/audit';
import type { ConsumedStepUp } from '../../../platform/authz';
import { surfaceOfKey, type LanguageSurface } from '../domain/surfaces';
import { supportedLanguage, type SupportedLanguageCode } from '../domain/supported-languages';
import { allowsKind, allowsLanguage } from '../domain/translator-scope';
import type { AiDraftMarks } from '../domain/translation-list';
import {
  EMPTY_PLAN,
  hasNewClaim,
  humanReviewOf,
  isAiDraft,
  keyFacts,
  MAX_PAGE_KEYS_READ,
  needsTwoPeople,
  sameWords,
  MAX_PAGE_PREFIXES_READ,
  MAX_PAGE_TEXT_LENGTH,
  MAX_PAGE_TEXTS,
  PAGE_KEY,
  PAGE_KEY_PREFIX,
  planKeySync,
  planPageSync,
  SITE_KINDS,
  TRANSLATION_LIST_STATUSES,
  type AiSource,
  type KeyKind,
  type KeySyncPlan,
  type SaveProblem,
  type TranslationListStatus,
  type TranslationStatus,
} from '../domain/translation';
import { LANGUAGES_MAIL_APPROVE_STEP_UP } from '../contracts/step-up';
import { judgeSave, needsApprovalCode } from './judge';
import { carryTexts, textsToCarry } from './key-moves-flow';
import { adminAccountId, stepUpFailure, type FieldIssue } from './languages-flow';
import type { KeyMove } from './ports/translation-manifest-source';
import type { TranslationsDependencies } from './translations-dependencies';
import { takeTurns } from './take-turns';
import type {
  CatalogueKey,
  StatusCounts,
  TranslationKeyRecord,
  TranslationRecord,
  TranslationRevision,
} from './ports/translation.repository';

// The translation store (ADR-0057 decisions 8 and 9). A translator saves a text; the automatic
// checks decide its status; sensitive texts wait for a second person who is not the author. Every
// write checks the version the translator saw, writes its revision row and an audit row, and notes
// the catalogue change, all in one unit.

const logger = new Logger('TranslationsFlow');

/** Changes made within this window share one catalogue version (design 6.2). */
export const CATALOGUE_BATCH_WINDOW_MS = 5000;

export type TranslationsFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] }
  /** The language is not added to the Market, or is its default language. */
  | { readonly code: 'languages.not-found' }
  | { readonly code: 'translations.key-not-found' }
  /** Someone saved the text first (a stale `expectedVersion`): reload. */
  | { readonly code: 'translations.conflict' }
  /** A check refused the text; the problems name a placeholder, tag or category, never the text. */
  | { readonly code: 'translations.rejected'; readonly problems: readonly SaveProblem[] }
  | { readonly code: 'translations.not-awaiting-approval' }
  /** The approver wrote the text: a second person must approve it. */
  | { readonly code: 'translations.own-text' }
  /** The words of an AI draft that nobody approved, saved as a person's own: approve it instead. */
  | { readonly code: 'translations.ai-draft' }
  /** A protected text of a mail: `subject` names what the two-step code has to be given for. */
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
      readonly subject?: string;
    }
  | { readonly code: 'access.unavailable' };

// ---- input checks --------------------------------------------------------------------------

interface TargetInput {
  readonly language?: unknown;
  readonly key?: unknown;
}

/** The language to translate into, or null after a field issue. */
export function languageOf(
  deps: TranslationsDependencies,
  context: CallContext,
  input: TargetInput,
  fields: FieldIssue[],
): SaveTarget | null {
  const entry = supportedLanguage(input?.language);
  if (entry === null) fields.push({ path: 'language', code: 'value' });
  else if (entry.code === deps.defaults.defaultLanguage(context.market)) {
    fields.push({ path: 'language', code: 'default-language' });
  } else return { language: entry.code, plurals: entry.pluralCategories };
  return null;
}

function targetOf(
  deps: TranslationsDependencies,
  context: CallContext,
  input: TargetInput,
  fields: FieldIssue[],
): (SaveTarget & { readonly key: string }) | null {
  const target = languageOf(deps, context, input, fields);
  const key = input?.key;
  if (typeof key !== 'string' || !KEY_PATTERN.test(key)) {
    fields.push({ path: 'key', code: 'value' });
    return null;
  }
  return target === null ? null : { ...target, key };
}

const isVersion = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

// ---- save ----------------------------------------------------------------------------------

export interface SaveTranslationInput extends TargetInput {
  readonly text?: unknown;
  readonly asDraft?: unknown;
  /** The version the translator saw: 0 when there is no translation yet. */
  readonly expectedVersion?: unknown;
}

export interface TranslationRowView {
  readonly key: string;
  readonly kind: KeyKind;
  readonly area: string;
  readonly english: string;
  /** `missing` when no translation exists yet. */
  readonly status: TranslationListStatus;
  readonly text: string | null;
  readonly sensitive: boolean;
  /** 0 when there is no translation yet. */
  readonly version: number;
  readonly updatedAt: Temporal.Instant | null;
  /** The translation was saved by the asking admin. */
  readonly mine: boolean;
  /** Needs a second person and the asking admin did not write it; or is an AI draft. */
  readonly approvableByYou: boolean;
  /** The marks of an AI draft that waits for its approver; null for every other text. */
  readonly aiDraft: AiDraftMarks | null;
  /** A panel text with a claim word that its English does not have (a warning, not a refusal). */
  readonly newClaim: boolean;
  /** A specialist human translator still has to look at the text; it stops nothing. */
  readonly needsHumanReview: boolean;
}

function rowOf(
  language: string,
  key: TranslationKeyRecord,
  row: TranslationRecord | undefined,
  adminId: Id<'Account'>,
): TranslationRowView {
  return {
    key: key.key,
    kind: key.kind,
    area: areaOf(key.key),
    english: key.english,
    status: row?.status ?? 'missing',
    text: row?.text ?? null,
    sensitive: row?.sensitive ?? false,
    version: row?.version ?? 0,
    updatedAt: row?.updatedAt ?? null,
    mine: row !== undefined && row.authorAccountId === adminId,
    approvableByYou:
      row !== undefined &&
      (isAiDraft(row) || (row.status === 'needs-approval' && row.authorAccountId !== adminId)),
    aiDraft:
      row !== undefined && row.ai !== null && isAiDraft(row)
        ? { doubts: row.ai.doubts, note: row.ai.note }
        : null,
    newClaim: hasNewClaim({
      language,
      kind: key.kind,
      english: key.english,
      text: row?.text ?? null,
    }),
    needsHumanReview: row?.needsHumanReview ?? false,
  };
}

/** What one write of a text needs: the target, the key and the row the writer saw. */
export interface SaveTarget {
  readonly language: string;
  readonly plurals: readonly string[];
}

/**
 * Notes a save or an approval for the readers of a surface. This node judged the text with its own claim
 * words. When a newer release judges the texts, or has done so (this node is of the release before, or
 * came back with a rollback), that no longer covers all of them, and the publish gate waits for a new run.
 */
export async function noteTextChange(
  deps: Pick<TranslationsDependencies, 'translations' | 'manifest'>,
  market: MarketContext,
  language: string,
  surface: LanguageSurface,
  now: Temporal.Instant,
): Promise<void> {
  await deps.translations.noteChange(market, language, surface, now, CATALOGUE_BATCH_WINDOW_MS);
  if (surface === 'site') {
    await deps.translations.noteOlderSave(market, deps.manifest.current().release);
  }
}

/**
 * Writes one text inside the caller's open unit: the version check, the automatic checks (which
 * decide the status), the row with its revision, the audit row and, unless `noteChange` is false,
 * the catalogue change. A refusal writes nothing, so a caller that saves many texts in one unit
 * (the XLSX import) keeps the rows that passed.
 */
export async function writeText(
  deps: TranslationsDependencies,
  context: CallContext,
  adminId: Id<'Account'>,
  target: SaveTarget,
  key: TranslationKeyRecord,
  existing: TranslationRecord | null,
  request: {
    readonly text: string;
    readonly asDraft: boolean;
    readonly expectedVersion: number;
    readonly noteChange?: boolean;
    /** The text is an AI draft: it is always saved as a Draft, and nobody is its author. */
    readonly ai?: AiSource;
    /** The file of the AI draft asks for a specialist's look; the rule of the store may ask too. */
    readonly humanReview?: boolean;
  },
  now: Temporal.Instant,
): Promise<Result<{ readonly row: TranslationRowView }, TranslationsFailure>> {
  if ((existing?.version ?? 0) !== request.expectedVersion) {
    return err({ code: 'translations.conflict' });
  }
  const ai = request.ai ?? null;
  const authorAccountId = ai === null ? adminId : null;
  // The words of an AI draft saved again are no edit: that makes nobody the author and lets nothing go
  // live (ADR-0068 decision 5). Once the English changed there is no draft to approve any more, and the
  // person who says that the words still fit becomes their author.
  if (
    ai === null &&
    existing !== null &&
    isAiDraft(existing) &&
    sameWords(existing.text, request.text)
  ) {
    return err({ code: 'translations.ai-draft' });
  }
  const judged = judgeSave({
    language: target.language,
    key: key.key,
    kind: key.kind,
    english: key.english,
    text: request.text,
    pluralCategories: target.plurals,
    asDraft: request.asDraft || ai !== null,
  });
  if (!judged.ok) return err({ code: 'translations.rejected', problems: judged.error });
  // The checks above judged the text against this English; a sync may have moved it since.
  if (!(await deps.translations.holdKey(context.market, key.key, key.fingerprint))) {
    return err({ code: 'translations.conflict' });
  }
  const needsHumanReview = humanReviewOf(
    {
      key: key.key,
      english: key.english,
      text: request.text,
      ai,
      asked: request.humanReview === true,
    },
    existing,
  );
  const version = (existing?.version ?? 0) + 1;
  const id = existing?.id ?? deps.ids.next<'Translation'>();
  const revision: TranslationRevision = {
    id: deps.ids.next<'TranslationRevision'>(),
    translationId: id,
    language: target.language,
    key: key.key,
    version,
    action: 'save',
    text: request.text,
    status: judged.value.status,
    englishFingerprint: key.fingerprint,
    changedAt: now,
    changedBy: authorAccountId,
    ai,
  };
  const record: TranslationRecord = {
    id,
    language: target.language,
    key: key.key,
    text: request.text,
    status: judged.value.status,
    englishFingerprint: key.fingerprint,
    sensitive: judged.value.sensitive,
    version,
    authorAccountId,
    ai,
    approvedByAccountId: null,
    needsHumanReview,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  const written =
    existing === null
      ? await deps.translations.insert(context.market, record, revision)
      : await deps.translations.update(
          context.market,
          {
            id,
            expectedVersion: existing.version,
            text: request.text,
            status: record.status,
            englishFingerprint: record.englishFingerprint,
            sensitive: record.sensitive,
            authorAccountId,
            ai,
            approvedByAccountId: null,
            // The same words saved again are no edit and decide nothing about the flag.
            ...(ai === null && sameWords(existing.text, request.text) ? {} : { needsHumanReview }),
            at: now,
          },
          revision,
        );
  if (!written) return err({ code: 'translations.conflict' });
  await deps.audit.record(
    context,
    TranslationSaved.entry(id, {
      after: {
        language: target.language as SupportedLanguageCode,
        status: record.status,
        sensitive: record.sensitive,
        version,
        author: ai === null ? 'person' : 'ai',
      },
    }),
  );
  if (request.noteChange !== false) {
    await noteTextChange(deps, context.market, target.language, surfaceOfKey(key.key), now);
  }
  return ok({ row: rowOf(target.language, key, record, adminId) });
}

export async function saveTranslation(
  deps: TranslationsDependencies,
  context: CallContext,
  input: SaveTranslationInput,
): Promise<Result<{ readonly row: TranslationRowView }, TranslationsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: FieldIssue[] = [];
  const target = targetOf(deps, context, input, fields);
  if (typeof input?.text !== 'string') fields.push({ path: 'text', code: 'type' });
  if (input?.asDraft !== undefined && typeof input.asDraft !== 'boolean') {
    fields.push({ path: 'asDraft', code: 'type' });
  }
  if (!isVersion(input?.expectedVersion)) fields.push({ path: 'expectedVersion', code: 'type' });
  if (fields.length > 0 || target === null) return err({ code: 'validation.failed', fields });
  const request = {
    text: input.text as string,
    asDraft: input.asDraft === true,
    expectedVersion: input.expectedVersion as number,
  };
  const access = await deps.translators.accessOf(context);
  if (!allowsLanguage(access, target.language)) return err({ code: 'access.denied' });
  const now = deps.clock.now();

  const result = await deps.unitOfWork.run<
    { readonly row: TranslationRowView },
    TranslationsFailure
  >(context.market, async () => {
    const language = await deps.languages.find(context.market, target.language);
    if (language === null) return err({ code: 'languages.not-found' });
    const key = await deps.translations.findKey(context.market, target.key);
    // A key outside the account's surfaces is as unknown to it as one that does not exist.
    if (key === null || key.state !== 'active' || !allowsKind(access, key.kind)) {
      return err({ code: 'translations.key-not-found' });
    }
    const existing = await deps.translations.find(context.market, target.language, target.key);
    return writeText(deps, context, adminId, target, key, existing, request, now);
  });
  logOutcome(context, 'save', target.language, result);
  return result;
}

// ---- approve -------------------------------------------------------------------------------

/** The most keys one approval takes: the texts of a row of the list, which share English and translation. */
export const MAX_APPROVED_KEYS = 100;

export interface ApproveTranslationInput extends TargetInput {
  /** The version the approver read. */
  readonly expectedVersion?: unknown;
  /** Instead of `key` and `expectedVersion`: several keys with the same English and the same translation. */
  readonly keys?: unknown;
}

interface WantedText {
  readonly key: string;
  readonly expectedVersion: number;
}

/** The keys of a request in key order, each with the version that was read; null after a field issue. */
export function wantedTexts(
  input: Pick<ApproveTranslationInput, 'key' | 'keys' | 'expectedVersion'>,
  fields: FieldIssue[],
): readonly WantedText[] | null {
  const isGroup = input.keys !== undefined;
  const raw: unknown = isGroup ? input.keys : [input];
  if (isGroup && (input.key !== undefined || input.expectedVersion !== undefined)) {
    fields.push({ path: 'keys', code: 'value' });
    return null;
  }
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_APPROVED_KEYS) {
    fields.push({ path: 'keys', code: 'value' });
    return null;
  }
  const wanted: WantedText[] = [];
  raw.forEach(
    (entry: { readonly key?: unknown; readonly expectedVersion?: unknown } | null, at) => {
      const path = isGroup ? `keys.${at}.` : '';
      const key = entry?.key;
      const expectedVersion = entry?.expectedVersion;
      if (
        typeof key !== 'string' ||
        !KEY_PATTERN.test(key) ||
        wanted.some((other) => other.key === key)
      ) {
        fields.push({ path: `${path}key`, code: 'value' });
      } else if (!isVersion(expectedVersion) || expectedVersion === 0) {
        fields.push({ path: `${path}expectedVersion`, code: 'type' });
      } else {
        wanted.push({ key, expectedVersion });
      }
    },
  );
  return wanted.sort((one, other) => (one.key < other.key ? -1 : 1));
}

/** One text of an approval, checked and not yet written. */
export interface Approval {
  readonly key: TranslationKeyRecord;
  readonly existing: TranslationRecord;
  readonly sensitive: boolean;
}

/** What the two-step code of an approval is for: these words, at these versions, for this English. */
const approvalSubject = (language: string, approvals: readonly Approval[]): string =>
  `mail-translation:${createHash('sha256')
    .update(
      JSON.stringify([
        language,
        approvals.map(({ key, existing }) => [
          key.key,
          key.fingerprint,
          existing.version,
          existing.text,
        ]),
      ]),
    )
    .digest('hex')}`;

/**
 * Approves one text, or the texts of one row of the list: all of them or none. The protected texts of a
 * mail among them take one two-step code, spent in the same unit.
 */
export async function approveTranslation(
  deps: TranslationsDependencies,
  context: CallContext,
  input: ApproveTranslationInput,
): Promise<
  Result<
    { readonly row: TranslationRowView; readonly rows: readonly TranslationRowView[] },
    TranslationsFailure
  >
> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: FieldIssue[] = [];
  const target = languageOf(deps, context, input, fields);
  const wanted = wantedTexts(input, fields);
  if (fields.length > 0 || target === null || wanted === null) {
    return err({ code: 'validation.failed', fields });
  }
  const access = await deps.translators.accessOf(context);
  if (!allowsLanguage(access, target.language)) return err({ code: 'access.denied' });
  const now = deps.clock.now();

  const result = await deps.unitOfWork.run<
    { readonly row: TranslationRowView; readonly rows: readonly TranslationRowView[] },
    TranslationsFailure
  >(context.market, async () => {
    const approvals: Approval[] = [];
    for (const { key: name, expectedVersion } of wanted) {
      const key = await deps.translations.findKey(context.market, name);
      // A key outside the account's surfaces is as unknown to it as one that does not exist.
      if (key === null || key.state !== 'active' || !allowsKind(access, key.kind)) {
        return err({ code: 'translations.key-not-found' });
      }
      const existing = await deps.translations.find(context.market, target.language, name);
      if (existing === null) return err({ code: 'translations.key-not-found' });
      if (existing.version !== expectedVersion) return err({ code: 'translations.conflict' });
      const checked = checkApproval(target, key, existing, adminId);
      if (!checked.ok) return checked;
      approvals.push(checked.value);
    }
    // The approver read one English text and one translation: nothing else is approved with them.
    const [first] = approvals as [Approval];
    if (
      approvals.some(
        ({ key, existing }) =>
          key.english !== first.key.english || existing.text !== first.existing.text,
      )
    ) {
      return err({ code: 'translations.conflict' });
    }
    const coded = approvals.filter(({ key }) => needsApprovalCode(key));
    let proof: ConsumedStepUp | null = null;
    if (coded.length > 0) {
      const subject = approvalSubject(target.language, coded);
      const consumed = await deps.stepUp.consume(context, LANGUAGES_MAIL_APPROVE_STEP_UP, subject);
      if (!consumed.ok) {
        const refused = stepUpFailure(consumed.error);
        return err('actionKey' in refused ? { ...refused, subject } : refused);
      }
      proof = consumed.value;
    }
    const rows: TranslationRowView[] = [];
    for (const approval of approvals) {
      const ownProof = coded.includes(approval) ? proof : null;
      const row = await writeApproval(
        deps,
        context,
        adminId,
        target.language,
        approval,
        ownProof,
        now,
      );
      if (row === null) return err({ code: 'translations.conflict' });
      rows.push(row);
    }
    // Last, so that nobody waits for a version while this unit waits for a text.
    for (const surface of new Set(approvals.map(({ key }) => surfaceOfKey(key.key)))) {
      await noteTextChange(deps, context.market, target.language, surface, now);
    }
    return ok({ row: rows[0] as TranslationRowView, rows });
  });
  logOutcome(context, 'approve', target.language, result);
  return result;
}

/** Whether this person may approve the text now; the checks of a save run again. */
export function checkApproval(
  target: SaveTarget,
  key: TranslationKeyRecord,
  existing: TranslationRecord,
  adminId: Id<'Account'>,
): Result<Approval, TranslationsFailure> {
  const waits = existing.status === 'needs-approval' || isAiDraft(existing);
  if (!waits || existing.englishFingerprint !== key.fingerprint) {
    return err({ code: 'translations.not-awaiting-approval' });
  }
  if (existing.authorAccountId === adminId) return err({ code: 'translations.own-text' });
  // The checks run again: the claim lists or the English rules may have moved since the save.
  const judged = judgeSave({
    language: target.language,
    key: key.key,
    kind: key.kind,
    english: key.english,
    text: existing.text,
    pluralCategories: target.plurals,
    asDraft: false,
  });
  return judged.ok
    ? ok({ key, existing, sensitive: judged.value.sensitive })
    : err({ code: 'translations.rejected', problems: judged.error });
}

/** The audit row of one approved text: which two-step code opened it, when it is a protected one. */
export function approvalEntry({
  language,
  existing,
  status,
  proof,
}: {
  readonly language: string;
  readonly existing: Approval['existing'];
  readonly status: TranslationStatus;
  readonly proof: ConsumedStepUp | null;
}) {
  return TranslationApproved.entry(existing.id, {
    before: { status: existing.status },
    after: {
      language: language as SupportedLanguageCode,
      status,
      version: existing.version + 1,
      author: existing.ai === null ? 'person' : 'ai',
      stepUpSessionId: proof?.sessionId ?? null,
      stepUpVerifiedAt: proof?.verifiedAt ?? null,
    },
  });
}

/**
 * What an approval makes of a text. The first of two people takes an AI draft over as its author. No approval
 * is the specialist's look, so it says nothing of the flag "Needs human review" (ADR-0068 decision 5).
 */
export function approvedState({ key, existing, sensitive }: Approval, adminId: Id<'Account'>) {
  const first = existing.ai !== null && needsTwoPeople(key.key);
  return {
    status: first ? ('needs-approval' as const) : ('reviewed' as const),
    sensitive,
    authorAccountId: first ? adminId : existing.authorAccountId,
    ai: first ? null : existing.ai,
    approvedByAccountId: first ? null : adminId,
  };
}

/** The approved text with its revision and audit row; null when somebody changed it meanwhile. */
async function writeApproval(
  deps: TranslationsDependencies,
  context: CallContext,
  adminId: Id<'Account'>,
  language: string,
  approval: Approval,
  proof: ConsumedStepUp | null,
  now: Temporal.Instant,
): Promise<TranslationRowView | null> {
  const { key, existing } = approval;
  const approved = approvedState(approval, adminId);
  const version = existing.version + 1;
  const revision: TranslationRevision = {
    id: deps.ids.next<'TranslationRevision'>(),
    translationId: existing.id,
    language,
    key: key.key,
    version,
    action: 'approve',
    text: existing.text,
    status: approved.status,
    englishFingerprint: existing.englishFingerprint,
    changedAt: now,
    changedBy: adminId,
    ai: null,
  };
  const changed = await deps.translations.update(
    context.market,
    {
      id: existing.id,
      expectedVersion: existing.version,
      text: existing.text,
      englishFingerprint: existing.englishFingerprint,
      ...approved,
      at: now,
    },
    revision,
  );
  if (!changed) return null;
  await deps.audit.record(
    context,
    approvalEntry({ language, existing, status: approved.status, proof }),
  );
  return rowOf(language, key, { ...existing, ...approved, version, updatedAt: now }, adminId);
}

// ---- list and coverage ---------------------------------------------------------------------

export const LIST_PAGE_SIZE_MAX = 200;

export interface ListTranslationsInput {
  readonly language?: unknown;
  readonly status?: unknown;
  readonly area?: unknown;
  readonly search?: unknown;
  readonly mine?: unknown;
  readonly sort?: unknown;
  readonly page?: unknown;
  readonly pageSize?: unknown;
}

export interface TranslationListView {
  readonly language: string;
  readonly rows: readonly TranslationRowView[];
  /** Rows matching every filter, before paging. */
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  /** Per status over every active key, whatever the other filters say (the tabs' counts). */
  readonly counts: StatusCounts;
  /** The areas of the active keys, for the area filter. */
  readonly areas: readonly string[];
}

const emptyCounts = (): Record<TranslationListStatus, number> => ({
  missing: 0,
  draft: 0,
  reviewed: 0,
  'needs-approval': 0,
  changed: 0,
  obsolete: 0,
});

export async function listTranslations(
  deps: TranslationsDependencies,
  context: CallContext,
  input: ListTranslationsInput,
  /** Only what waits for an approver: Needs approval, and the AI drafts. */
  toApprove = false,
): Promise<Result<TranslationListView, TranslationsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: FieldIssue[] = [];
  const entry = supportedLanguage(input?.language);
  if (entry === null || entry.code === deps.defaults.defaultLanguage(context.market)) {
    fields.push({ path: 'language', code: 'value' });
  }
  let statuses: readonly TranslationListStatus[] | null = null;
  if (input?.status !== undefined) {
    const wanted = Array.isArray(input.status) ? input.status : [input.status];
    if (
      wanted.length === 0 ||
      wanted.length > TRANSLATION_LIST_STATUSES.length ||
      !wanted.every((s) => TRANSLATION_LIST_STATUSES.includes(s as TranslationListStatus))
    ) {
      fields.push({ path: 'status', code: 'value' });
    } else {
      statuses = wanted as TranslationListStatus[];
    }
  }
  if (input?.area !== undefined && (typeof input.area !== 'string' || input.area.length > 64)) {
    fields.push({ path: 'area', code: 'value' });
  }
  if (
    input?.search !== undefined &&
    (typeof input.search !== 'string' || input.search.length > 200)
  ) {
    fields.push({ path: 'search', code: 'value' });
  }
  if (input?.mine !== undefined && typeof input.mine !== 'boolean') {
    fields.push({ path: 'mine', code: 'type' });
  }
  if (input?.sort !== undefined && input.sort !== 'key' && input.sort !== 'updated') {
    fields.push({ path: 'sort', code: 'value' });
  }
  const page = input?.page === undefined ? 1 : input.page;
  if (!Number.isSafeInteger(page) || (page as number) < 1)
    fields.push({ path: 'page', code: 'value' });
  const pageSize = input?.pageSize === undefined ? 50 : input.pageSize;
  if (
    !Number.isSafeInteger(pageSize) ||
    (pageSize as number) < 1 ||
    (pageSize as number) > LIST_PAGE_SIZE_MAX
  ) {
    fields.push({ path: 'pageSize', code: 'value' });
  }
  if (fields.length > 0 || entry === null) return err({ code: 'validation.failed', fields });
  if (toApprove) statuses = ['needs-approval'];

  const search = typeof input.search === 'string' ? input.search.trim() : '';
  const size = pageSize as number;
  const current = page as number;
  const access = await deps.translators.accessOf(context);
  if (!allowsLanguage(access, entry.code)) return err({ code: 'access.denied' });
  const { kinds } = access;
  return deps.unitOfWork.run<TranslationListView, TranslationsFailure>(
    context.market,
    async () => {
      const [listed, areas] = await Promise.all([
        deps.translations.listRows(context.market, {
          language: entry.code,
          viewer: adminId,
          kinds,
          statuses,
          aiDrafts: toApprove,
          area: typeof input.area === 'string' ? input.area : null,
          mine: input.mine === true,
          search: search === '' ? null : search,
          sort: input.sort === 'updated' ? 'updated' : 'key',
          offset: Math.min((current - 1) * size, Number.MAX_SAFE_INTEGER),
          limit: size,
        }),
        deps.translations.areas(context.market, entry.code, kinds),
      ]);
      return ok({
        language: entry.code,
        rows: listed.rows.map(({ updatedAtMs, ...row }) => ({
          ...row,
          newClaim: hasNewClaim({ ...row, language: entry.code }),
          updatedAt:
            updatedAtMs === null ? null : Temporal.Instant.fromEpochMilliseconds(updatedAtMs),
        })),
        total: listed.total,
        page: current,
        pageSize: size,
        counts: listed.counts,
        areas,
      });
    },
    { readOnly: true },
  );
}

export interface LanguageCoverageView {
  readonly language: string;
  /** Active keys of the counted kinds: the site, its mails and its pages unless others are named. */
  readonly total: number;
  readonly counts: StatusCounts;
  /** Whole percent of the active keys that are Reviewed (100 only when every key is). */
  readonly percent: number;
}

/** Coverage of every language the Market has added (Settings › Languages). */
export async function viewTranslationCoverage(
  deps: TranslationsDependencies,
  context: CallContext,
  kinds: readonly KeyKind[] = SITE_KINDS,
): Promise<Result<readonly LanguageCoverageView[], TranslationsFailure>> {
  const defaultLanguage = deps.defaults.defaultLanguage(context.market);
  return deps.unitOfWork.run<readonly LanguageCoverageView[], TranslationsFailure>(
    context.market,
    async () => {
      const added = (await deps.languages.list(context.market)).filter(
        (row) => row.language !== defaultLanguage,
      );
      const { activeKeys, byLanguage } = await deps.translations.coverage(context.market, kinds);
      const views = added.map(({ language }): LanguageCoverageView => {
        const counts = emptyCounts();
        for (const [status, count] of byLanguage.get(language) ?? []) counts[status] = count;
        counts.missing = activeKeys - Object.values(counts).reduce((sum, count) => sum + count, 0);
        return {
          language,
          total: activeKeys,
          counts,
          percent:
            activeKeys === 0 ? 0 : Math.min(100, Math.floor((counts.reviewed * 100) / activeKeys)),
        };
      });
      return ok(views);
    },
    { readOnly: true },
  );
}

// ---- key sync ------------------------------------------------------------------------------

export interface KeySyncReport {
  readonly outcome: 'synced' | 'up-to-date';
  readonly inserted: number;
  readonly changed: number;
  readonly revived: number;
  readonly obsolete: number;
  /** Translations of a text that was cut into several, written for the new keys. */
  readonly carried: number;
}

/**
 * Keys a sync reads per statement, and writes per unit of work. The claim check of 1,000 texts takes
 * about a tenth of a second, in turns with the other work of the worker (`take-turns.ts`).
 */
export const SYNC_READ_KEYS = 1000;
export const SYNC_BATCH_KEYS = 500;

const NOTHING_SYNCED: KeySyncReport = {
  outcome: 'up-to-date',
  inserted: 0,
  changed: 0,
  revived: 0,
  obsolete: 0,
  carried: 0,
};

/** The keys whose stored facts are not what the running code works out. */
async function factsToStore(keys: readonly CatalogueKey[]) {
  const turn = takeTurns();
  const stale: ({ readonly key: string } & ReturnType<typeof keyFacts>)[] = [];
  for (const entry of keys) {
    await turn();
    const facts = keyFacts(entry.key, entry.english);
    if (facts.area !== entry.area || facts.claimWord !== entry.claimWord) {
      stale.push({ key: entry.key, ...facts });
    }
  }
  return stale;
}

/**
 * Every key of the Market, read in key order a page at a time, each page in its own unit; and the
 * keys whose stored facts are out of date.
 */
async function wholeCatalogue(
  deps: TranslationsDependencies,
  context: CallContext,
): Promise<{ readonly keys: readonly CatalogueKey[]; readonly staleFacts: readonly string[] }> {
  const keys: CatalogueKey[] = [];
  const staleFacts: string[] = [];
  for (;;) {
    const page = await deps.unitOfWork.run<readonly CatalogueKey[], never>(
      context.market,
      async () =>
        ok(
          await deps.translations.cataloguePage(
            context.market,
            keys.at(-1)?.key ?? null,
            SYNC_READ_KEYS,
          ),
        ),
      { readOnly: true },
    );
    if (!page.ok) throw new Error('languages.sync-translation-keys: the read failed');
    keys.push(...page.value);
    staleFacts.push(...(await factsToStore(page.value)).map((entry) => entry.key));
    if (page.value.length < SYNC_READ_KEYS) return { keys, staleFacts };
  }
}

/**
 * The release step (ADR-0057 decision 9): only when the running release is newer than the recorded
 * one, bring the key catalogue to the manifest. Translations whose English changed become Changed,
 * those of a removed key Obsolete; none is deleted. The translations of a text that the release cut
 * into several are carried over to the new keys, once (key-moves-flow.ts).
 *
 * It works in batches, so a catalogue of any size never holds the Market's sync lock or a
 * transaction for long. A first short unit notes the release as under way; each batch is a unit of
 * its own that takes the lock, checks that no newer release has started or ended, reads its keys
 * again and plans them again; the last unit records the release. So a run that stopped half way
 * is finished by the next one (nothing is done twice), two workers of one release share the work and
 * only the first to end reports it, and a worker of an older release changes nothing.
 *
 * When the release is already recorded, only the facts the list filters by are repaired (a worker
 * of the release before may have written a key without them).
 */
export async function syncTranslationKeys(
  deps: TranslationsDependencies,
  context: CallContext,
): Promise<Result<KeySyncReport, TranslationsFailure>> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  const manifest = deps.manifest.current();
  const { market } = context;

  /** Under the lock: whether this release still has keys to sync, only facts to repair, or neither. */
  const turn = async (): Promise<'sync' | 'facts' | 'none'> => {
    await deps.translations.lockKeySync(market);
    const { recorded, syncing } = await deps.translations.syncState(market);
    if (syncing !== null && syncing > manifest.release) return 'none';
    if (recorded === null || manifest.release > recorded.release) return 'sync';
    return manifest.release === recorded.release ? 'facts' : 'none';
  };
  const report = (value: KeySyncReport): Result<KeySyncReport, never> => {
    logger.log({
      msg: 'languages.translation-keys-synced',
      ...value,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok(value);
  };

  const begun = await deps.unitOfWork.run<'sync' | 'facts' | 'none', TranslationsFailure>(
    market,
    async () => {
      const mode = await turn();
      if (mode === 'sync')
        await deps.translations.startSync(market, manifest.release, deps.clock.now());
      return ok(mode);
    },
  );
  if (!begun.ok) return begun;
  const mode = begun.value;
  if (mode === 'none') return report(NOTHING_SYNCED);

  const { keys: existing, staleFacts } = await wholeCatalogue(deps, context);
  const wanted = new Map(manifest.keys.map((entry) => [entry.key, entry]));
  const planned = mode === 'sync' ? planKeySync(manifest, existing) : null;
  const moved = new Set(
    planned === null
      ? []
      : [
          ...[...planned.insert, ...planned.changed, ...planned.revived].map((entry) => entry.key),
          ...planned.obsolete,
          ...planned.codeMoved.map((entry) => entry.key),
        ],
  );
  for (const key of staleFacts) moved.add(key);
  // A text that was cut into several is a batch of its own, before the others: its translations move in
  // the unit that ends the old key. One text at a time, because a unit has little time and each language
  // adds a few rows per piece; a run that stops halfway goes on with the texts that are left.
  const batches: { readonly keys: readonly string[]; readonly move: KeyMove | null }[] = [];
  for (const move of deps.manifest.moves?.() ?? []) {
    if (planned?.obsolete.includes(move.from) !== true) continue;
    const own = [move.from, ...move.into].filter((key) => moved.delete(key));
    batches.push({ keys: own.sort(), move });
  }
  const keys = [...moved].sort();
  for (let start = 0; start < keys.length; start += SYNC_BATCH_KEYS) {
    batches.push({ keys: keys.slice(start, start + SYNC_BATCH_KEYS), move: null });
  }

  const done = { inserted: 0, changed: 0, revived: 0, obsolete: 0, carried: 0 };
  for (const { keys: batch, move } of batches) {
    const written = await deps.unitOfWork.run<
      { readonly plan: KeySyncPlan; readonly carried: number } | null,
      TranslationsFailure
    >(market, async () => {
      if ((await turn()) !== mode) return ok(null);
      const current = await deps.translations.catalogueKeys(market, batch);
      const plan =
        mode === 'sync'
          ? planKeySync(
              {
                ...manifest,
                keys: batch.flatMap((key) => {
                  const entry = wanted.get(key);
                  return entry === undefined ? [] : [entry];
                }),
              },
              current,
            )
          : EMPTY_PLAN;
      // The batch's own time: a text saved while the run was under way is older than its change.
      const now = deps.clock.now();
      const texts =
        move === null ? [] : await textsToCarry(deps, market, move, current, plan.insert);
      const taken = await deps.translations.applySync(market, plan, manifest.release, now);
      const carried = await carryTexts(deps, context, texts);
      // A changed or revived key got its facts with its new English.
      const rewritten = new Set([...plan.changed, ...plan.revived].map((entry) => entry.key));
      await deps.translations.storeFacts(
        market,
        await factsToStore(current.filter((entry) => !rewritten.has(entry.key))),
      );
      for (const { language, surface } of taken) {
        await deps.translations.noteChange(
          market,
          language,
          surface,
          now,
          CATALOGUE_BATCH_WINDOW_MS,
        );
      }
      return ok({ plan, carried });
    });
    if (!written.ok) return written;
    // Another worker ended this release, or a newer one started: the rest is theirs.
    if (written.value === null) return report(NOTHING_SYNCED);
    const { plan, carried } = written.value;
    done.inserted += plan.insert.length;
    done.changed += plan.changed.length;
    done.revived += plan.revived.length;
    done.obsolete += plan.obsolete.length;
    done.carried += carried;
  }
  if (mode === 'facts') return report(NOTHING_SYNCED);

  const ended = await deps.unitOfWork.run<boolean, TranslationsFailure>(market, async () => {
    if ((await turn()) !== 'sync') return ok(false);
    await deps.translations.recordRelease(
      market,
      { release: manifest.release, hash: manifest.hash },
      deps.clock.now(),
    );
    return ok(true);
  });
  if (!ended.ok) return ended;
  return report(ended.value ? { outcome: 'synced', ...done } : NOTHING_SYNCED);
}

// ---- page texts ----------------------------------------------------------------------------

export interface PageTextsInput {
  /** `page.<page>.` (a legal page has no texts here: it is never translated). */
  readonly prefix: unknown;
  /** Every text the page shows now: its key under the prefix and its English. */
  readonly texts: unknown;
}

export interface PageSyncReport {
  readonly inserted: number;
  readonly changed: number;
  readonly revived: number;
  readonly obsolete: number;
}

/** The page texts of a sync request, or the fields that are wrong. */
function readPageTexts(
  input: PageTextsInput,
): Result<{ prefix: string; texts: { key: string; english: string }[] }, FieldIssue[]> {
  const fields: FieldIssue[] = [];
  const prefix = input?.prefix;
  if (typeof prefix !== 'string' || !PAGE_KEY_PREFIX.test(prefix)) {
    fields.push({ path: 'prefix', code: 'format' });
  }
  const raw = input?.texts;
  if (!Array.isArray(raw) || raw.length > MAX_PAGE_TEXTS) {
    fields.push({ path: 'texts', code: 'format' });
  }
  if (fields.length > 0) return err(fields);
  const seen = new Set<string>();
  const texts: { key: string; english: string }[] = [];
  (raw as unknown[]).forEach((entry, index) => {
    const key = (entry as { key?: unknown } | null)?.key;
    const english = (entry as { english?: unknown } | null)?.english;
    if (
      typeof key !== 'string' ||
      !PAGE_KEY.test(key) ||
      !key.startsWith(prefix as string) ||
      seen.has(key)
    ) {
      fields.push({ path: `texts.${index}.key`, code: 'format' });
      return;
    }
    if (
      typeof english !== 'string' ||
      english.trim() === '' ||
      english.length > MAX_PAGE_TEXT_LENGTH
    ) {
      fields.push({ path: `texts.${index}.english`, code: 'format' });
      return;
    }
    seen.add(key);
    texts.push({ key, english });
  });
  return fields.length > 0 ? err(fields) : ok({ prefix: prefix as string, texts });
}

/**
 * A page sync (storefront, when an information page is published): the page's key set becomes
 * exactly `texts`. New texts are Missing in every language; a text whose English moved makes its
 * translations Changed; a text gone from the page makes them Obsolete. Nothing is deleted, no code
 * key is touched, and the same texts again change nothing, so a repeated delivery is harmless. Runs
 * under the Market's key-sync lock, like a release sync. Rule `system`.
 */
export async function syncPageTexts(
  deps: TranslationsDependencies,
  context: CallContext,
  input: PageTextsInput,
): Promise<Result<PageSyncReport, TranslationsFailure>> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  const parsed = readPageTexts(input);
  if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.error });
  const { prefix, texts } = parsed.value;
  const now = deps.clock.now();
  const result = await deps.unitOfWork.run<PageSyncReport, TranslationsFailure>(
    context.market,
    async () => {
      await deps.translations.lockKeySync(context.market);
      const existing = await deps.translations.keysWithPrefix(context.market, prefix);
      const plan = planPageSync(
        prefix,
        texts.map((text) => ({ ...text, fingerprint: fingerprintOf(text.english) })),
        existing,
      );
      if (
        plan.insert.length + plan.changed.length + plan.revived.length + plan.obsolete.length >
        0
      ) {
        await deps.translations.applyPageSync(context.market, plan, now);
      }
      return ok({
        inserted: plan.insert.length,
        changed: plan.changed.length,
        revived: plan.revived.length,
        obsolete: plan.obsolete.length,
      });
    },
  );
  if (result.ok) {
    // Counts and the page prefix only: never a text.
    logger.log({
      msg: 'languages.page-texts-synced',
      prefix,
      ...result.value,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
  return result;
}

export interface PageTextsView {
  readonly language: string;
  /** Reviewed texts by key; a key with no entry shows its English. */
  readonly texts: Readonly<Record<string, string>>;
}

/** The page prefixes of a read: one `prefix`, or up to {@link MAX_PAGE_PREFIXES_READ} `prefixes`. */
function prefixesOf(input: {
  readonly prefix?: unknown;
  readonly prefixes?: unknown;
}): readonly string[] | null {
  const raw =
    input?.prefixes !== undefined
      ? input.prefixes
      : input?.prefix !== undefined
        ? [input.prefix]
        : null;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_PAGE_PREFIXES_READ) return null;
  const valid = raw.every(
    (prefix): prefix is string => typeof prefix === 'string' && PAGE_KEY_PREFIX.test(prefix),
  );
  return valid ? [...new Set(raw)] : null;
}

/**
 * The Reviewed texts of one page (or of a page's showcases, several prefixes in one read) in a
 * Published language, or null for the default language, a language that is not Published, or a
 * prefix that is not a page's: the buyer then reads the English. Rule `anonymous`: published texts
 * are no secret.
 */
export async function readPageTextsOf(
  deps: TranslationsDependencies,
  context: CallContext,
  input: {
    readonly language?: unknown;
    readonly prefix?: unknown;
    readonly prefixes?: unknown;
  },
): Promise<PageTextsView | null> {
  const prefixes = prefixesOf(input ?? {});
  if (prefixes === null) return null;
  const unit = await deps.unitOfWork.run<PageTextsView | null, never>(
    context.market,
    async () => {
      const language = await publishedLanguage(deps, context, input?.language);
      if (language === null) return ok(null);
      const texts = await deps.translations.pageTexts(context.market, language, prefixes);
      return ok({ language, texts: Object.fromEntries(texts) });
    },
    { readOnly: true },
  );
  return unit.ok ? unit.value : null;
}

/**
 * Which of these page keys have a Reviewed text, for every Published language of the Market but
 * the default one (a language with none has an empty list): an admin list warns with it about texts
 * buyers still read in English. No key at all answers the languages alone. Null for a key that is
 * not a page's or more than {@link MAX_PAGE_KEYS_READ}. Rule `anonymous`: keys only, and the texts
 * behind them are published.
 */
export async function readReviewedPageKeys(
  deps: TranslationsDependencies,
  context: CallContext,
  input: { readonly keys?: unknown },
): Promise<Readonly<Record<string, readonly string[]>> | null> {
  const raw = input?.keys;
  if (!Array.isArray(raw) || raw.length > MAX_PAGE_KEYS_READ) return null;
  const keys = raw.filter((key): key is string => typeof key === 'string' && PAGE_KEY.test(key));
  if (keys.length !== raw.length) return null;
  const unit = await deps.unitOfWork.run<Readonly<Record<string, readonly string[]>>, never>(
    context.market,
    async () => {
      const fallback = deps.defaults.defaultLanguage(context.market);
      const languages = (await deps.languages.list(context.market))
        .filter((row) => row.state === 'published' && row.language !== fallback)
        .map((row) => row.language);
      const reviewed =
        languages.length === 0 || keys.length === 0
          ? new Map<string, readonly string[]>()
          : await deps.translations.reviewedPageKeys(context.market, languages, [...new Set(keys)]);
      return ok(Object.fromEntries(languages.map((code) => [code, reviewed.get(code) ?? []])));
    },
    { readOnly: true },
  );
  return unit.ok ? unit.value : null;
}

// ---- catalogue reads -----------------------------------------------------------------------

export interface TranslationCatalogueView {
  readonly language: string;
  readonly version: number;
  /** Reviewed texts by key; a key with no entry shows its English. */
  readonly messages: Readonly<Record<string, string>>;
  /** The fingerprint of the English that each text of a mail follows, by key. */
  readonly follows: Readonly<Record<string, string>>;
}

async function publishedLanguage(
  deps: TranslationsDependencies,
  context: CallContext,
  language: unknown,
): Promise<string | null> {
  const entry = supportedLanguage(language);
  if (entry === null || entry.code === deps.defaults.defaultLanguage(context.market)) return null;
  const row = await deps.languages.find(context.market, entry.code);
  return row?.state === 'published' ? entry.code : null;
}

/**
 * The Reviewed texts of a Published language and the catalogue version, or null when the language
 * is the default (its English is code), not added, a Draft or Turned off: the buyer then sees the
 * default language. A pending change whose batch window has closed becomes a new version here.
 */
export async function readTranslationCatalogue(
  deps: TranslationsDependencies,
  context: CallContext,
  input: { readonly language?: unknown },
): Promise<TranslationCatalogueView | null> {
  const unit = await deps.unitOfWork.run<TranslationCatalogueView | null, never>(
    context.market,
    async () => {
      const language = await publishedLanguage(deps, context, input?.language);
      if (language === null) return ok(null);
      const version = await deps.translations.settleVersion(
        context.market,
        language,
        'site',
        deps.clock.now(),
        CATALOGUE_BATCH_WINDOW_MS,
      );
      const texts = await deps.translations.reviewedTexts(context.market, language);
      const entries = [...texts];
      return ok({
        language,
        version,
        messages: Object.fromEntries(entries.map(([key, { text }]) => [key, text])),
        follows: Object.fromEntries(
          entries.flatMap(([key, { kind, englishFingerprint }]) =>
            kind === 'email' ? [[key, englishFingerprint]] : [],
          ),
        ),
      });
    },
  );
  return unit.ok ? unit.value : null;
}

/** The catalogue version alone (a cheap read for the site's cache check), or null as above. */
export async function readCatalogueVersion(
  deps: TranslationsDependencies,
  context: CallContext,
  input: { readonly language?: unknown },
): Promise<{ readonly language: string; readonly version: number } | null> {
  const unit = await deps.unitOfWork.run<{ language: string; version: number } | null, never>(
    context.market,
    async () => {
      const language = await publishedLanguage(deps, context, input?.language);
      if (language === null) return ok(null);
      const version = await deps.translations.settleVersion(
        context.market,
        language,
        'site',
        deps.clock.now(),
        CATALOGUE_BATCH_WINDOW_MS,
      );
      return ok({ language, version });
    },
  );
  return unit.ok ? unit.value : null;
}

function logOutcome(
  context: CallContext,
  action: string,
  language: string,
  result: Result<unknown, TranslationsFailure>,
): void {
  // Codes only: never a key, a text or a problem's detail.
  logger.log({
    msg: `languages.translation-${action}`,
    outcome: result.ok ? 'done' : result.error.code,
    language,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

export type { TranslationStatus };
