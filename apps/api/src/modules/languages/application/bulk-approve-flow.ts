import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { isHumanOnlyText, recheckDraft } from '@mondapac/translation-kit';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { TranslationsApprovedInBulk } from '../domain/audit';
import { surfaceOfKey } from '../domain/surfaces';
import {
  supportedLanguage,
  type SupportedLanguage,
  type SupportedLanguageCode,
} from '../domain/supported-languages';
import { englishClaims, hasNewClaim, isAiDraft } from '../domain/translation';
import { judgeSave } from './judge';
import { allowsKind, allowsLanguage } from '../domain/translator-scope';
import type {
  AiDraftPart,
  TranslationKeyRecord,
  TranslationRecord,
} from './ports/translation.repository';
import { adminAccountId, type FieldIssue } from './languages-flow';
import type { TranslationsDependencies } from './translations-dependencies';
import { CATALOGUE_BATCH_WINDOW_MS, type TranslationsFailure } from './translations-flow';

// A person approves the AI drafts of one area of a panel together, after reading a sample of them
// (ADR-0068 decision 5). Only panel texts that are not sensitive and have no doubt: the texts that
// buyers read, a claim word the English does not have and a doubtful draft are read one by one.

const logger = new Logger('BulkApproveFlow');

/** The most texts one approval takes, so that its sample still says something and it ends in seconds. */
export const BULK_APPROVE_MAX = 1000;
/** How many of them the person reads before. */
export const BULK_APPROVE_SAMPLE = 20;
/** Texts written in one unit of work. */
const UNIT_ROWS = 200;

export type BulkKind = 'admin' | 'seller';
export const BULK_KINDS: readonly BulkKind[] = ['admin', 'seller'];

export interface BulkPart {
  readonly language: string;
  readonly kind: BulkKind;
  readonly area: string;
}

export interface BulkPartInput {
  readonly language?: unknown;
  readonly kind?: unknown;
  readonly area?: unknown;
}

export interface AiDraftPartsView {
  readonly parts: readonly AiDraftPart[];
}

export interface BulkSampleView {
  /** The texts this approval would make live. */
  readonly texts: number;
  /** Whether the area holds more of them than one approval takes. */
  readonly more: boolean;
  /** Names exactly these texts at their versions: the approval sends it back. */
  readonly digest: string;
  readonly sample: readonly {
    readonly key: string;
    readonly english: string;
    readonly text: string;
  }[];
}

export interface BulkApprovalView {
  readonly approved: number;
  /** Texts that somebody changed while the approval ran: they stay as they are. */
  readonly skipped: number;
}

interface Draft {
  readonly key: TranslationKeyRecord;
  readonly row: TranslationRecord;
}

function partOf(
  deps: TranslationsDependencies,
  context: CallContext,
  input: BulkPartInput | undefined,
): Result<BulkPart & { readonly entry: SupportedLanguage }, TranslationsFailure> {
  const fields: FieldIssue[] = [];
  const entry = supportedLanguage(input?.language);
  if (entry === null || entry.code === deps.defaults.defaultLanguage(context.market))
    fields.push({ path: 'language', code: 'value' });
  const kind = BULK_KINDS.find((each) => each === input?.kind);
  if (kind === undefined) fields.push({ path: 'kind', code: 'value' });
  const area = input?.area;
  if (typeof area !== 'string' || area === '' || area.length > 200)
    fields.push({ path: 'area', code: 'value' });
  if (fields.length > 0 || entry === null || kind === undefined || typeof area !== 'string')
    return err({ code: 'validation.failed', fields });
  return ok({ language: entry.code, kind, area, entry });
}

/** Whether the draft may be approved with others: every check again, as the lists may have moved since the import. */
function mayGoTogether({ key, row }: Draft, language: SupportedLanguage): boolean {
  if (!isAiDraft(row) || row.ai === null || row.ai.doubts.length > 0) return false;
  if (row.englishFingerprint !== key.fingerprint || isHumanOnlyText(key)) return false;
  if (englishClaims(key.english)) return false;
  if (
    hasNewClaim({ language: language.code, kind: key.kind, english: key.english, text: row.text })
  )
    return false;
  const again = recheckDraft({ language: language.code, english: key.english, text: row.text });
  if (again.errors.length + again.doubts.length > 0) return false;
  const judged = judgeSave({
    language: language.code,
    key: key.key,
    kind: key.kind,
    english: key.english,
    text: row.text,
    pluralCategories: language.pluralCategories,
    asDraft: false,
  });
  return judged.ok && !judged.value.sensitive;
}

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

const digestOf = (drafts: readonly Draft[]): string =>
  sha256(drafts.map(({ row }) => `${row.id}:${row.version}`).join('\n'));

/** The drafts one approval takes. Must run inside a unit of work. */
async function draftsOf(
  deps: TranslationsDependencies,
  context: CallContext,
  part: BulkPart & { readonly entry: SupportedLanguage },
): Promise<{ readonly drafts: readonly Draft[]; readonly more: boolean }> {
  // Read on until there are enough: a rule that changed since the import may refuse a whole page.
  const drafts: Draft[] = [];
  let after: string | null = null;
  while (drafts.length <= BULK_APPROVE_MAX) {
    const page: readonly Draft[] = await deps.translations.plainAiDrafts(context.market, {
      language: part.language,
      kind: part.kind,
      area: part.area,
      after,
      limit: BULK_APPROVE_MAX,
    });
    drafts.push(...page.filter((draft) => mayGoTogether(draft, part.entry)));
    if (page.length < BULK_APPROVE_MAX) break;
    after = (page.at(-1) as Draft).key.key;
  }
  return { drafts: drafts.slice(0, BULK_APPROVE_MAX), more: drafts.length > BULK_APPROVE_MAX };
}

/** `languages.list-ai-draft-parts`: the areas of the panels that hold AI drafts of a language. */
export async function listAiDraftParts(
  deps: TranslationsDependencies,
  context: CallContext,
  input: { readonly language?: unknown },
): Promise<Result<AiDraftPartsView, TranslationsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const entry = supportedLanguage(input?.language);
  if (entry === null)
    return err({ code: 'validation.failed', fields: [{ path: 'language', code: 'value' }] });
  const access = await deps.translators.accessOf(context);
  if (!allowsLanguage(access, entry.code)) return err({ code: 'access.denied' });
  const kinds = BULK_KINDS.filter((kind) => allowsKind(access, kind));
  return deps.unitOfWork.run<AiDraftPartsView, TranslationsFailure>(
    context.market,
    async () => {
      const parts = await deps.translations.aiDraftParts(context.market, entry.code, kinds);
      return ok({
        parts: [...parts].sort((a, b) =>
          a.kind === b.kind ? (a.area < b.area ? -1 : 1) : a.kind < b.kind ? -1 : 1,
        ),
      });
    },
    { readOnly: true },
  );
}

/**
 * `languages.sample-ai-drafts`: what one approval of a part would take, with a sample to read. The digest
 * picks the sample, so the same texts always show the same ones and nobody chooses them.
 */
export async function sampleAiDrafts(
  deps: TranslationsDependencies,
  context: CallContext,
  input: BulkPartInput,
): Promise<Result<BulkSampleView, TranslationsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const part = partOf(deps, context, input);
  if (!part.ok) return part;
  const access = await deps.translators.accessOf(context);
  if (!allowsLanguage(access, part.value.language) || !allowsKind(access, part.value.kind))
    return err({ code: 'access.denied' });
  return deps.unitOfWork.run<BulkSampleView, TranslationsFailure>(
    context.market,
    async () => {
      const { drafts, more } = await draftsOf(deps, context, part.value);
      const digest = digestOf(drafts);
      const sample = drafts
        .map((draft) => ({ draft, order: sha256(`${digest}:${draft.key.key}`) }))
        .sort((a, b) => (a.order < b.order ? -1 : 1))
        .slice(0, BULK_APPROVE_SAMPLE)
        .map(({ draft: { key, row } }) => ({ key: key.key, english: key.english, text: row.text }));
      return ok({ texts: drafts.length, more, digest, sample });
    },
    { readOnly: true },
  );
}

/**
 * `languages.approve-ai-drafts`: approves the texts that the digest names. When a text of the part changed
 * since the sample was read, or one was added, nothing is approved (`translations.conflict`). A text that
 * changes while this runs keeps its new state and is counted. Each text gets its own row in the history;
 * the audit log gets one row per unit of work that says how many.
 */
export async function approveAiDrafts(
  deps: TranslationsDependencies,
  context: CallContext,
  input: BulkPartInput & { readonly digest?: unknown },
): Promise<Result<BulkApprovalView, TranslationsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const part = partOf(deps, context, input);
  if (!part.ok) return part;
  const digest = input.digest;
  if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/u.test(digest))
    return err({ code: 'validation.failed', fields: [{ path: 'digest', code: 'format' }] });
  const access = await deps.translators.accessOf(context);
  if (!allowsLanguage(access, part.value.language) || !allowsKind(access, part.value.kind))
    return err({ code: 'access.denied' });
  const { market } = context;

  const seen = await deps.unitOfWork.run<
    { readonly id: Id<'MarketLanguage'>; readonly drafts: readonly Draft[] },
    TranslationsFailure
  >(
    market,
    async () => {
      const added = await deps.languages.find(market, part.value.language);
      if (added === null) return err({ code: 'languages.not-found' });
      const { drafts } = await draftsOf(deps, context, part.value);
      if (drafts.length === 0 || digestOf(drafts) !== digest)
        return err({ code: 'translations.conflict' });
      return ok({ id: added.id, drafts });
    },
    { readOnly: true },
  );
  if (!seen.ok) return seen;

  let approved = 0;
  const { drafts, id } = seen.value;
  const now = deps.clock.now();
  for (let from = 0; from < drafts.length; from += UNIT_ROWS) {
    const unit = await deps.unitOfWork.run<number, TranslationsFailure>(market, async () => {
      let done = 0;
      for (const { key, row } of drafts.slice(from, from + UNIT_ROWS)) {
        const kept = {
          text: row.text,
          englishFingerprint: row.englishFingerprint,
          status: 'reviewed' as const,
        };
        // A key sync that moves the English waits for this unit, and then sees the approved text.
        if (!(await deps.translations.holdKey(market, key.key, key.fingerprint))) continue;
        const written = await deps.translations.update(
          market,
          {
            ...kept,
            id: row.id,
            expectedVersion: row.version,
            sensitive: false,
            authorAccountId: null,
            ai: row.ai,
            approvedByAccountId: adminId,
            at: now,
          },
          {
            ...kept,
            id: deps.ids.next<'TranslationRevision'>(),
            translationId: row.id,
            language: row.language,
            key: key.key,
            version: row.version + 1,
            action: 'approve',
            changedAt: now,
            changedBy: adminId,
            ai: null,
          },
        );
        if (written) done += 1;
      }
      if (done > 0) {
        await deps.translations.noteChange(
          market,
          part.value.language,
          surfaceOfKey((drafts[from] as Draft).key.key),
          now,
          CATALOGUE_BATCH_WINDOW_MS,
        );
      }
      // One row per unit, in the unit: an approval that stops halfway is on record as far as it came.
      if (done > 0) {
        await deps.audit.record(
          context,
          TranslationsApprovedInBulk.entry(id, {
            after: {
              language: part.value.entry.code as SupportedLanguageCode,
              kind: part.value.kind,
              approved: done,
              sample: Math.min(BULK_APPROVE_SAMPLE, drafts.length),
            },
          }),
        );
      }
      return ok(done);
    });
    if (!unit.ok) return unit;
    approved += unit.value;
  }
  logger.log({
    msg: 'languages.ai-drafts-approved',
    outcome: 'approved',
    approved,
    language: part.value.language,
    marketId: market.marketId,
    correlationId: context.correlationId,
  });
  return ok({ approved, skipped: drafts.length - approved });
}
