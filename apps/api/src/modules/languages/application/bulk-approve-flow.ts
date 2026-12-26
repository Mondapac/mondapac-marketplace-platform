import { createHash } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import { recheckDraft } from '@mondapac/translation-kit';
import { err, ok, type Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { ConsumedStepUp } from '../../../platform/authz';
import { MAX_UNIT_TIMEOUT_MS } from '../../../platform/unit-of-work/unit-of-work';
import { LANGUAGES_MAIL_APPROVE_STEP_UP } from '../contracts/step-up';
import { TranslationsApprovedInBulk } from '../domain/audit';
import { DRAFT_SUBJECTS, draftSubjects, type DraftSubject } from '../domain/draft-subjects';
import { surfaceOfKey, type LanguageSurface } from '../domain/surfaces';
import {
  supportedLanguage,
  type SupportedLanguage,
  type SupportedLanguageCode,
} from '../domain/supported-languages';
import { KEY_KINDS, needsTwoPeople, type KeyKind } from '../domain/translation';
import { needsApprovalCode } from './judge';
import { allowsKind, allowsLanguage, type TranslatorAccess } from '../domain/translator-scope';
import type { AiDraftPart } from './ports/translation.repository';
import { adminAccountId, stepUpFailure, type FieldIssue } from './languages-flow';
import type { TranslationsDependencies } from './translations-dependencies';
import {
  approvalEntry,
  approvedState,
  checkApproval,
  noteTextChange,
  type Approval,
  type TranslationsFailure,
} from './translations-flow';

// A person approves the AI drafts of a language together, after reading a sample of them (ADR-0068
// decision 5; owner decision of 26 Dec 2026): all of them, those of one place, or those of one area. The
// sensitive and the doubtful ones are among them, and the person is told how many there are; a translator
// corrects texts later (the list's filter `unedited`). It takes exactly what the person could approve one by
// one: a text that the checks refuse stays a draft, a text that needs two people gets the first of them, and
// the protected texts of the mails take a two-step code.

const logger = new Logger('BulkApproveFlow');

/** The most texts one approval takes, so that it ends within the time a load balancer waits. */
export const BULK_APPROVE_MAX = 5000;
/** How many of them the person reads before. */
export const BULK_APPROVE_SAMPLE = 20;
/** How many of the sample are doubtful or sensitive, when there are that many. */
const SAMPLE_OF_SUBJECTS = 10;
/** Drafts read at once. */
const READ_ROWS = 200;
/** The most drafts one request reads, also when the checks refuse them all. */
const READ_MAX = 10_000;
/**
 * How long the checks hold the process before other requests get their turn. Their time grows with the
 * length of a text (about 25 ms for 1,000 letters), so it is measured and not counted in texts.
 */
const CHECK_MS = 25;
/** Texts written in one unit of work. */
const UNIT_ROWS = 200;

/** Without a kind: every place the person may work on. Without an area: all of the place. */
export interface BulkPartInput {
  readonly language?: unknown;
  readonly kind?: unknown;
  readonly area?: unknown;
}

interface BulkPart {
  readonly language: string;
  readonly kind: KeyKind | null;
  readonly area: string | null;
  readonly entry: SupportedLanguage;
}

export interface AiDraftPartsView {
  readonly parts: readonly AiDraftPart[];
}

/** How many of the texts have each subject; one text can have several. */
export type SubjectCounts = Readonly<Record<DraftSubject, number>>;

export interface BulkSampleView {
  /** The texts this approval takes. */
  readonly texts: number;
  /** Whether the part holds more of them than one approval takes. */
  readonly more: boolean;
  readonly subjects: SubjectCounts;
  /** Of `texts`: a second person has to approve them after this. */
  readonly twoPeople: number;
  /** Of `texts`: protected texts of the mails. When there are any, the approval takes a two-step code. */
  readonly coded: number;
  /** Drafts that the checks refuse: a person corrects them in the list. */
  readonly refused: number;
  /** Names exactly these texts at their versions: the approval sends it back. */
  readonly digest: string;
  readonly sample: readonly {
    readonly key: string;
    readonly english: string;
    readonly text: string;
    readonly subjects: readonly DraftSubject[];
  }[];
}

export interface BulkApprovalView {
  /** Live now. */
  readonly approved: number;
  /** Approved by the first of two people: somebody else approves them too. */
  readonly waiting: number;
  /** Changed by somebody meanwhile: left as they are. */
  readonly skipped: number;
}

interface Draft extends Approval {
  readonly subjects: readonly DraftSubject[];
}

function partOf(
  deps: TranslationsDependencies,
  context: CallContext,
  input: BulkPartInput | undefined,
): Result<BulkPart, TranslationsFailure> {
  const fields: FieldIssue[] = [];
  const entry = supportedLanguage(input?.language);
  if (entry === null || entry.code === deps.defaults.defaultLanguage(context.market))
    fields.push({ path: 'language', code: 'value' });
  const kind = input?.kind === undefined ? null : KEY_KINDS.find((each) => each === input.kind);
  if (kind === undefined) fields.push({ path: 'kind', code: 'value' });
  const area = input?.area === undefined ? null : input.area;
  // The same area name may stand in several places: it means nothing without one.
  if (
    area !== null &&
    (typeof area !== 'string' || area === '' || area.length > 200 || input?.kind === undefined)
  )
    fields.push({ path: 'area', code: 'value' });
  if (fields.length > 0 || entry === null || kind === undefined)
    return err({ code: 'validation.failed', fields });
  return ok({ language: entry.code, kind, area: area as string | null, entry });
}

/** The places the approval is about; null when the account may not work on them. */
function kindsOf(access: TranslatorAccess, part: BulkPart): readonly KeyKind[] | null {
  if (!allowsLanguage(access, part.language)) return null;
  const kinds = (part.kind === null ? KEY_KINDS : [part.kind]).filter((kind) =>
    allowsKind(access, kind),
  );
  return kinds.length === 0 ? null : kinds;
}

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

const digestOf = (drafts: readonly Draft[]): string =>
  sha256(drafts.map(({ existing }) => `${existing.id}:${existing.version}`).join('\n'));

/** The drafts one approval takes, in key order. Must run inside a unit of work. */
async function draftsOf(
  deps: TranslationsDependencies,
  context: CallContext,
  adminId: Id<'Account'>,
  part: BulkPart,
  kinds: readonly KeyKind[],
): Promise<{
  readonly drafts: readonly Draft[];
  readonly more: boolean;
  readonly refused: number;
}> {
  const { code: language, pluralCategories: plurals } = part.entry;
  const drafts: Draft[] = [];
  let refused = 0;
  let after: string | null = null;
  let read = 0;
  let ended = false;
  let since = performance.now();
  // Read on until there are enough: a rule that changed since the import may refuse a whole page.
  while (!ended && read < READ_MAX && drafts.length <= BULK_APPROVE_MAX) {
    const page: Awaited<ReturnType<typeof deps.translations.aiDraftPage>> =
      await deps.translations.aiDraftPage(context.market, {
        language,
        kinds,
        area: part.area,
        after,
        limit: READ_ROWS,
      });
    for (const { key, row } of page) {
      if (performance.now() - since >= CHECK_MS) {
        await setImmediate();
        since = performance.now();
      }
      const checked = checkApproval({ language, plurals }, key, row, adminId);
      if (!checked.ok) {
        refused += 1;
        continue;
      }
      // The stored marks are not trusted: the checks run again and may find more.
      const again = recheckDraft({ language, english: key.english, text: row.text });
      const doubts = [...(row.ai?.doubts ?? []), ...again.doubts];
      const subjects = draftSubjects({ ...key, language, text: row.text, doubts });
      drafts.push({
        ...checked.value,
        subjects:
          again.errors.length > 0 && !subjects.includes('doubt')
            ? ['doubt', ...subjects]
            : subjects,
      });
    }
    read += page.length;
    ended = page.length < READ_ROWS;
    after = page.at(-1)?.key.key ?? null;
  }
  return {
    drafts: drafts.slice(0, BULK_APPROVE_MAX),
    more: !ended || drafts.length > BULK_APPROVE_MAX,
    refused,
  };
}

/** The sample: the digest picks it. Half of it is doubtful or sensitive, when there are that many. */
function sampleOf(drafts: readonly Draft[], digest: string): readonly Draft[] {
  const picked = drafts
    .map((draft) => ({ draft, order: sha256(`${digest}:${draft.key.key}`) }))
    .sort((a, b) => (a.order < b.order ? -1 : 1))
    .map(({ draft }) => draft);
  const first = picked.filter(({ subjects }) => subjects.length > 0).slice(0, SAMPLE_OF_SUBJECTS);
  const rest = picked.filter((draft) => !first.includes(draft));
  return [...first, ...rest].slice(0, BULK_APPROVE_SAMPLE);
}

/** `languages.list-ai-draft-parts`: the places and areas that hold AI drafts of a language. */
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
  const kinds = KEY_KINDS.filter((kind) => allowsKind(access, kind));
  return deps.unitOfWork.run<AiDraftPartsView, TranslationsFailure>(
    context.market,
    async () => {
      const parts = await deps.translations.aiDraftParts(context.market, entry.code, kinds);
      return ok({
        parts: [...parts].sort((a, b) =>
          a.kind === b.kind
            ? a.area < b.area
              ? -1
              : 1
            : KEY_KINDS.indexOf(a.kind) - KEY_KINDS.indexOf(b.kind),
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
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const part = partOf(deps, context, input);
  if (!part.ok) return part;
  const kinds = kindsOf(await deps.translators.accessOf(context), part.value);
  if (kinds === null) return err({ code: 'access.denied' });
  return deps.unitOfWork.run<BulkSampleView, TranslationsFailure>(
    context.market,
    async () => {
      const { drafts, more, refused } = await draftsOf(deps, context, adminId, part.value, kinds);
      const digest = digestOf(drafts);
      return ok({
        texts: drafts.length,
        more,
        subjects: Object.fromEntries(
          DRAFT_SUBJECTS.map((subject) => [
            subject,
            drafts.filter(({ subjects }) => subjects.includes(subject)).length,
          ]),
        ) as Record<DraftSubject, number>,
        twoPeople: drafts.filter(({ key }) => needsTwoPeople(key.key)).length,
        coded: drafts.filter(({ key }) => needsApprovalCode(key)).length,
        refused,
        digest,
        sample: sampleOf(drafts, digest).map(({ key, existing, subjects }) => ({
          key: key.key,
          english: key.english,
          text: existing.text,
          subjects,
        })),
      });
    },
    { readOnly: true },
  );
}

/** Writes some of the texts inside the caller's open unit, with one row in the audit log. */
async function writeUnit(
  deps: TranslationsDependencies,
  context: CallContext,
  adminId: Id<'Account'>,
  part: BulkPart & {
    readonly languageId: Id<'MarketLanguage'>;
    readonly sample: number;
  },
  drafts: readonly Draft[],
  proof: ConsumedStepUp | null,
  now: Temporal.Instant,
): Promise<{ readonly approved: number; readonly waiting: number }> {
  const { market } = context;
  const changed = new Set<LanguageSurface>();
  const written: Draft[] = [];
  let waiting = 0;
  for (const draft of drafts) {
    const { key, existing } = draft;
    // A key sync that moves the English waits for this unit, and then sees the approved text.
    if (!(await deps.translations.holdKey(market, key.key, key.fingerprint))) continue;
    const state = approvedState(draft, adminId);
    const { text, englishFingerprint } = existing;
    const done = await deps.translations.update(
      market,
      {
        ...state,
        id: existing.id,
        expectedVersion: existing.version,
        text,
        englishFingerprint,
        at: now,
      },
      {
        id: deps.ids.next<'TranslationRevision'>(),
        translationId: existing.id,
        language: existing.language,
        key: key.key,
        version: existing.version + 1,
        action: 'approve',
        text,
        status: state.status,
        englishFingerprint,
        changedAt: now,
        changedBy: adminId,
        ai: null,
      },
    );
    if (!done) continue;
    written.push(draft);
    // The rows of the unit say how many; which protected texts a code opened is said one by one.
    if (proof !== null)
      await deps.audit.record(
        context,
        approvalEntry({ language: part.language, existing, status: state.status, proof }),
      );
    changed.add(surfaceOfKey(key.key));
    if (state.status === 'needs-approval') waiting += 1;
  }
  // In the order of a key sync, so that the two never wait for each other's rows.
  for (const surface of [...changed].sort())
    await noteTextChange(deps, market, part.language, surface, now);
  const approved = written.length - waiting;
  // One row per unit, in the unit: an approval that stops halfway is on record as far as it came.
  if (written.length > 0) {
    await deps.audit.record(
      context,
      TranslationsApprovedInBulk.entry(part.languageId, {
        after: {
          language: part.entry.code as SupportedLanguageCode,
          kind: part.kind,
          oneArea: part.area !== null,
          approved,
          waiting,
          doubtful: written.filter(({ subjects }) => subjects.includes('doubt')).length,
          sensitive: written.filter(({ sensitive }) => sensitive).length,
          sample: part.sample,
          stepUpSessionId: proof?.sessionId ?? null,
          stepUpVerifiedAt: proof?.verifiedAt ?? null,
        },
      }),
    );
  }
  return { approved, waiting };
}

/**
 * `languages.approve-ai-drafts`: approves the texts that the digest names. When a text of the part changed
 * since the sample was read, or one was added, nothing is approved (`translations.conflict`). A text that
 * changes while this runs keeps its new state and is counted. The protected texts of the mails go first, in
 * one unit with the two-step code they take: without the code nothing at all is approved. Each text gets its
 * own row in the history; the audit log gets one row per unit of work that says how many.
 */
export async function approveAiDrafts(
  deps: TranslationsDependencies,
  context: CallContext,
  input: BulkPartInput & { readonly digest?: unknown },
): Promise<Result<BulkApprovalView, TranslationsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const asked = partOf(deps, context, input);
  if (!asked.ok) return asked;
  const digest = input.digest;
  if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/u.test(digest))
    return err({ code: 'validation.failed', fields: [{ path: 'digest', code: 'format' }] });
  const kinds = kindsOf(await deps.translators.accessOf(context), asked.value);
  if (kinds === null) return err({ code: 'access.denied' });
  const { market } = context;

  const seen = await deps.unitOfWork.run<
    { readonly languageId: Id<'MarketLanguage'>; readonly drafts: readonly Draft[] },
    TranslationsFailure
  >(
    market,
    async () => {
      const added = await deps.languages.find(market, asked.value.language);
      if (added === null) return err({ code: 'languages.not-found' });
      const { drafts } = await draftsOf(deps, context, adminId, asked.value, kinds);
      if (drafts.length === 0 || digestOf(drafts) !== digest)
        return err({ code: 'translations.conflict' });
      return ok({ languageId: added.id, drafts });
    },
    { readOnly: true },
  );
  if (!seen.ok) return seen;

  const { drafts, languageId } = seen.value;
  const part = {
    ...asked.value,
    languageId,
    sample: Math.min(BULK_APPROVE_SAMPLE, drafts.length),
  };
  const now = deps.clock.now();
  const done = { approved: 0, waiting: 0 };
  const coded = drafts.filter(({ key }) => needsApprovalCode(key));
  if (coded.length > 0) {
    const subject = `mail-translation:${digest}`;
    const unit = await deps.unitOfWork.run<typeof done, TranslationsFailure>(
      market,
      async () => {
        const proof = await deps.stepUp.consume(context, LANGUAGES_MAIL_APPROVE_STEP_UP, subject);
        if (!proof.ok) {
          const refused = stepUpFailure(proof.error);
          return err('actionKey' in refused ? { ...refused, subject } : refused);
        }
        return ok(await writeUnit(deps, context, adminId, part, coded, proof.value, now));
      },
      { timeoutMs: MAX_UNIT_TIMEOUT_MS },
    );
    if (!unit.ok) return unit;
    done.approved += unit.value.approved;
    done.waiting += unit.value.waiting;
  }
  const plain = drafts.filter(({ key }) => !needsApprovalCode(key));
  for (let from = 0; from < plain.length; from += UNIT_ROWS) {
    const unit = await deps.unitOfWork.run<typeof done, TranslationsFailure>(market, async () =>
      ok(
        await writeUnit(
          deps,
          context,
          adminId,
          part,
          plain.slice(from, from + UNIT_ROWS),
          null,
          now,
        ),
      ),
    );
    if (!unit.ok) return unit;
    done.approved += unit.value.approved;
    done.waiting += unit.value.waiting;
  }
  logger.log({
    msg: 'languages.ai-drafts-approved',
    outcome: 'approved',
    ...done,
    language: part.language,
    marketId: market.marketId,
    correlationId: context.correlationId,
  });
  return ok({ ...done, skipped: drafts.length - done.approved - done.waiting });
}
