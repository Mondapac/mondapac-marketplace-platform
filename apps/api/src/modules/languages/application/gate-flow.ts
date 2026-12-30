import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Clock,
  Id,
  IdGenerator,
  MarketContext,
  Result,
} from '@mondapac/shared-kernel';
import { fingerprintOf } from '@mondapac/translation-kit';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { NativeReviewSigned, SiteLegalSignOffAdded } from '../domain/audit';
import {
  evaluateGate,
  LEGAL_PAGES,
  type FixedListCount,
  type GateAnswer,
  type GateCheck,
  type GateProgress,
  type LegalEnglish,
  type LegalPage,
  type LegalPageStatus,
  type SignedEnglish,
} from '../domain/publish-gate';
import { supportedLanguage, type SupportedLanguageCode } from '../domain/supported-languages';
import { allowsLanguage, allowsSite } from '../domain/translator-scope';
import type { KeyKind } from '../domain/translation';
import { adminAccountId, type FieldIssue } from './languages-flow';
import type { BuyerLanguageCounter } from './ports/buyer-language-count';
import type { LegalPagesNow, LegalPagesReader } from './ports/legal-pages';
import type { MarketDefaultLanguage } from './ports/market-default-language';
import type {
  MarketLanguageRecord,
  MarketLanguageRepository,
} from './ports/market-language.repository';
import type { TranslatorAccessReader } from './ports/translator-access';
import type { FixedListsReader } from './ports/fixed-lists';
import type { TranslationManifestSource } from './ports/translation-manifest-source';
import type { PublishGate, PublishGateAnswer } from './ports/publish-gate';
import {
  MAX_SIGN_OFF_FILE_BYTES,
  type SignOffFileRefusal,
  type SignOffFiles,
} from './ports/sign-off-files';
import type {
  LegalSignOffRecord,
  NativeReviewRecord,
  SignOffRepository,
} from './ports/sign-off.repository';
import type { TranslationRepository } from './ports/translation.repository';

// The full publish gate of a buyer language (ADR-0057 decision 7; language module design 5.2,
// build phase 10): the six checks, the lawyer's sign-off of the legal pages (one per Market, for
// showing their English in every language, ADR-0068 decision 7; name, date and approval file, voided
// when the English of one of them changes) and the native reviewer's one-time sign-off. The gate is
// read again on the server when a language is published.

const logger = new Logger('LanguageGateFlow');

export interface GateDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly languages: MarketLanguageRepository;
  readonly translations: TranslationRepository;
  readonly signOffs: SignOffRepository;
  readonly files: SignOffFiles;
  readonly fixedLists: FixedListsReader;
  readonly buyers: BuyerLanguageCounter;
  readonly legalPages: LegalPagesReader;
  readonly translators: TranslatorAccessReader;
  readonly defaults: MarketDefaultLanguage;
  readonly manifest: TranslationManifestSource;
  readonly audit: AuditWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export type GateFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] }
  /** The Market has not added the language (the default language has no gate). */
  | { readonly code: 'languages.not-found' }
  | { readonly code: 'languages.sign-off-not-found' }
  /** A legal page is not published yet: the lawyer signs all of them together. */
  | { readonly code: 'languages.legal-english-missing' }
  /** The published legal pages could not be read: nothing is signed. */
  | { readonly code: 'languages.legal-pages-unavailable' }
  /** The English of a legal page is not the one the admin was shown: they look again. */
  | { readonly code: 'languages.legal-english-changed' }
  /** The language is already signed off by a native reviewer. */
  | { readonly code: 'languages.native-review-done' }
  /** The signer published the language before: the review is another person's (never both by one). */
  | { readonly code: 'languages.publisher-cannot-sign' }
  /** Somebody changed the language meanwhile. */
  | { readonly code: 'languages.conflict' }
  | SignOffFileRefusal
  | { readonly code: 'access.unavailable' };

// ---- the gate --------------------------------------------------------------------------------

/** The content hash of each published page, as the gate compares and a sign-off keeps it. */
function legalEnglishOf(now: LegalPagesNow | null): LegalEnglish | null {
  if (now === null) return null;
  const hashes = LEGAL_PAGES.map((page) => [page, now[page]?.textHash ?? null] as const);
  return Object.fromEntries(hashes) as LegalEnglish;
}

/** The English of every legal page as a sign-off names it; null while one is not published. */
function toSign(english: LegalEnglish): Readonly<Record<LegalPage, string>> | null {
  return LEGAL_PAGES.every((page) => english[page] !== null)
    ? (english as Readonly<Record<LegalPage, string>>)
    : null;
}

/**
 * One value for the English of all legal pages, null while one is not published: the admin sends
 * back the one they were shown, so a page published meanwhile is never signed unseen.
 */
export function legalVersionOf(english: LegalEnglish): string | null {
  const signed = toSign(english);
  return signed === null
    ? null
    : fingerprintOf(LEGAL_PAGES.map((page) => `${page}=${signed[page]}`).join('\n'));
}

interface GateRead {
  readonly row: MarketLanguageRecord;
  readonly answer: GateAnswer;
  readonly legalSignOff: LegalSignOffRecord | null;
  readonly legalPages: LegalPagesNow | null;
  readonly legalVersion: string | null;
  readonly native: NativeReviewRecord | null;
}

/** How many active keys of one kind there are, and per language how many are Reviewed. */
async function readProgress(deps: GateDependencies, market: MarketContext, kind: KeyKind) {
  const { activeKeys, byLanguage } = await deps.translations.coverage(market, [kind]);
  return (language: string): GateProgress => ({
    done: byLanguage.get(language)?.get('reviewed') ?? 0,
    total: activeKeys,
  });
}

/**
 * Reads everything the gate of each language needs: the fixed-list counts and the published legal
 * pages first (other modules, outside any unit), then the languages, the counts of their texts and
 * the sign-offs in one read-only unit. The database counts: no translation is read. A language
 * the Market has not added is not in the answer.
 */
async function readGates(
  deps: GateDependencies,
  context: CallContext,
  languages: readonly string[],
): Promise<Result<ReadonlyMap<string, GateRead>, GateFailure>> {
  const { market } = context;
  const legalPages = await deps.legalPages.read(context);
  const legalEnglish = legalEnglishOf(legalPages);
  const lists = new Map<string, readonly FixedListCount[] | null>();
  for (const language of languages) {
    try {
      lists.set(language, await deps.fixedLists.count(market, language));
    } catch {
      lists.set(language, null);
    }
  }
  return deps.unitOfWork.run<ReadonlyMap<string, GateRead>, GateFailure>(
    market,
    async () => {
      const added = (await deps.languages.list(market)).filter((row) =>
        languages.includes(row.language),
      );
      const reads = new Map<string, GateRead>();
      if (added.length === 0) return ok(reads);
      const siteText = await readProgress(deps, market, 'site');
      const buyerEmails = await readProgress(deps, market, 'email');
      const legalSignOff = await deps.signOffs.newestLegal(market);
      const { claimsJudged } = await deps.translations.syncState(market);
      const release = deps.manifest.current().release;
      for (const row of added) {
        const { language } = row;
        const native = await deps.signOffs.nativeReview(market, row.id);
        const answer = evaluateGate({
          siteText: siteText(language),
          buyerEmails: buyerEmails(language),
          expectedLists: deps.fixedLists.expectedLists,
          fixedLists: lists.get(language) ?? null,
          claimWordsCovered: supportedLanguage(language)?.claimWordsCovered ?? false,
          claimsJudged: claimsJudged !== null && claimsJudged >= release,
          legalEnglish,
          signedEnglish: legalSignOff?.pages ?? null,
          nativeReviewSigned: native !== null,
        });
        reads.set(language, {
          row,
          answer,
          legalSignOff,
          legalPages,
          legalVersion: legalEnglish === null ? null : legalVersionOf(legalEnglish),
          native,
        });
      }
      return ok(reads);
    },
    { readOnly: true },
  );
}

/** The gate of one language; null when the Market has not added it. */
async function readGate(
  deps: GateDependencies,
  context: CallContext,
  language: string,
): Promise<Result<GateRead | null, GateFailure>> {
  const reads = await readGates(deps, context, [language]);
  return reads.ok ? ok(reads.value.get(language) ?? null) : reads;
}

const answerOf = ({ answer, native }: GateRead): PublishGateAnswer => ({
  ready: answer.ready,
  checksLeft: answer.checksLeft,
  onlyLegalPagesLeft: answer.onlyLegalPagesLeft,
  nativeReviewer: native?.reviewer ?? null,
});

/** The gate the publish use case asks again on the server (replaces the phase 3 pending gate). */
export class StorePublishGate implements PublishGate {
  constructor(private readonly deps: GateDependencies) {}

  async check(context: CallContext, language: string): Promise<PublishGateAnswer> {
    const read = await readGate(this.deps, context, language);
    if (!read.ok || read.value === null) return { ready: false, checksLeft: 1 };
    return answerOf(read.value);
  }

  async checkMany(
    context: CallContext,
    languages: readonly string[],
  ): Promise<ReadonlyMap<string, PublishGateAnswer>> {
    const reads = await readGates(this.deps, context, languages);
    if (!reads.ok) throw new Error('languages.publish-gate: the read failed');
    return new Map([...reads.value].map(([language, read]) => [language, answerOf(read)]));
  }
}

export interface LegalSignOffView {
  readonly id: string;
  readonly lawyerName: string;
  readonly signedOn: Temporal.PlainDate;
  readonly createdAt: Temporal.Instant;
  readonly fileSize: number;
}

const signOffView = (record: LegalSignOffRecord): LegalSignOffView => ({
  id: record.id,
  lawyerName: record.lawyerName,
  signedOn: record.signedOn,
  createdAt: record.createdAt,
  fileSize: record.fileSize,
});

export interface LanguageGateView {
  readonly language: string;
  readonly state: MarketLanguageRecord['state'];
  readonly version: number;
  readonly ready: boolean;
  readonly checksLeft: number;
  readonly checks: readonly GateCheck[];
  /** Per list; null when the fixed lists could not be counted. */
  readonly fixedLists: readonly FixedListCount[] | null;
  readonly legalPages: readonly {
    readonly page: LegalPage;
    readonly status: LegalPageStatus;
    /** The version people read now; null when none is published or it could not be read. */
    readonly versionNo: number | null;
    readonly publishedAt: Temporal.Instant | null;
  }[];
  /** The Market's newest sign-off of the legal pages, even one a change of the English has voided. */
  readonly legalSignOff: LegalSignOffView | null;
  /** The English a sign-off made now is for (sent back with it); null while a page is missing. */
  readonly legalVersion: string | null;
  readonly nativeReview: {
    readonly signedAt: Temporal.Instant;
    /** The asking admin signed it: they may not publish the language. */
    readonly byYou: boolean;
  } | null;
}

const languageIssue = (code: string): GateFailure => ({
  code: 'validation.failed',
  fields: [{ path: 'language', code }],
});

/** The language and default-language checks every gate input shares. */
function languageOf(
  deps: GateDependencies,
  context: CallContext,
  raw: unknown,
): Result<string, GateFailure> {
  const entry = supportedLanguage(raw);
  if (entry === null) return err(languageIssue('value'));
  if (entry.code === deps.defaults.defaultLanguage(context.market)) {
    return err(languageIssue('default-language'));
  }
  return ok(entry.code);
}

export interface TurnOffImpact {
  readonly language: string;
  /** Active buyers who keep the language on their profile; null when it could not be counted. */
  readonly buyers: number | null;
}

/**
 * The Turn off impact of one added language (design 5.3): how many active buyers keep it and will
 * see the default language. The count is read outside any unit from the owner of accounts.
 */
export async function viewTurnOffImpact(
  deps: GateDependencies,
  context: CallContext,
  input: { readonly language?: unknown },
): Promise<Result<TurnOffImpact, GateFailure>> {
  const language = languageOf(deps, context, input?.language);
  if (!language.ok) return language;
  const found = await deps.unitOfWork.run<boolean, GateFailure>(
    context.market,
    async () => ok((await deps.languages.find(context.market, language.value)) !== null),
    { readOnly: true },
  );
  if (!found.ok) return found;
  if (!found.value) return err({ code: 'languages.not-found' });
  return ok({
    language: language.value,
    buyers: await deps.buyers.count(context.market, language.value),
  });
}

/** The gate of one added language, as the language page shows it (the caller holds the view key). */
export async function viewLanguageGate(
  deps: GateDependencies,
  context: CallContext,
  input: { readonly language?: unknown },
): Promise<Result<LanguageGateView, GateFailure>> {
  const language = languageOf(deps, context, input?.language);
  if (!language.ok) return language;
  const read = await readGate(deps, context, language.value);
  if (!read.ok) return read;
  if (read.value === null) return err({ code: 'languages.not-found' });
  const { row, answer, legalSignOff, legalPages, legalVersion, native } = read.value;
  const actor = context.actor;
  const me = actor.kind === 'authenticated' ? actor.accountId : null;
  return ok({
    language: row.language,
    state: row.state,
    version: row.version,
    ready: answer.ready,
    checksLeft: answer.checksLeft,
    checks: answer.checks,
    fixedLists: answer.fixedLists,
    legalPages: answer.legalPages.map(({ page, status }) => ({
      page,
      status,
      versionNo: legalPages?.[page]?.versionNo ?? null,
      publishedAt: legalPages?.[page]?.publishedAt ?? null,
    })),
    legalSignOff: legalSignOff === null ? null : signOffView(legalSignOff),
    legalVersion,
    nativeReview:
      native === null ? null : { signedAt: native.signedAt, byYou: native.reviewer === me },
  });
}

// ---- the lawyer's sign-off -------------------------------------------------------------------

/** The longest lawyer name kept (the table CHECK holds the same bound). */
export const LAWYER_NAME_MAX_LENGTH = 120;
/** The longest base64 text of a file at the size limit, plus its padding. */
export const MAX_SIGN_OFF_BASE64_LENGTH = Math.ceil((MAX_SIGN_OFF_FILE_BYTES * 4) / 3) + 4;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A lawyer's name: trimmed, 1 to 120 characters, no control or bidi-control character. */
export function parseLawyerName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text.length === 0 || [...text].length > LAWYER_NAME_MAX_LENGTH) return null;
  if (/\p{Cc}|[‎‏؜‪-‮⁦-⁩]/u.test(text)) return null;
  return text;
}

/** An ISO date (YYYY-MM-DD) not after today in UTC (a sign-off is never dated in the future). */
export function parseSignedOn(raw: unknown, today: Temporal.PlainDate): Temporal.PlainDate | null {
  if (typeof raw !== 'string' || !DATE.test(raw)) return null;
  let date: Temporal.PlainDate;
  try {
    date = Temporal.PlainDate.from(raw, { overflow: 'reject' });
  } catch {
    return null;
  }
  if (Temporal.PlainDate.compare(date, today) > 0) return null;
  if (date.year < 2000) return null;
  return date;
}

const LEGAL_VERSION = /^[0-9a-f]{12}$/;

export interface AddLegalSignOffInput {
  /** The {@link legalVersionOf} the admin was shown. */
  readonly legalVersion?: unknown;
  readonly lawyerName?: unknown;
  /** YYYY-MM-DD: the date on the lawyer's approval. */
  readonly signedOn?: unknown;
  /** The approval file (a PDF), base64. */
  readonly file?: unknown;
}

/**
 * An admin records the lawyer's sign-off of the legal pages (ADR-0068 decision 7): the English of
 * every one of them, and showing them in English only in every language. One per Market; the newest
 * counts. Every page must be published, in the English the admin was shown. The file is stored
 * first (outside the unit; a file whose row is never written is left for a sweep), then the row with
 * the hash of each page's published content and an audit row in one unit.
 */
export async function addLegalSignOff(
  deps: GateDependencies,
  context: CallContext,
  input: AddLegalSignOffInput,
): Promise<Result<LegalSignOffView, GateFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: FieldIssue[] = [];
  const legalVersion = input?.legalVersion;
  if (typeof legalVersion !== 'string' || !LEGAL_VERSION.test(legalVersion)) {
    fields.push({ path: 'legalVersion', code: 'value' });
  }
  const lawyerName = parseLawyerName(input?.lawyerName);
  if (lawyerName === null) fields.push({ path: 'lawyerName', code: 'value' });
  const now = deps.clock.now();
  const signedOn = parseSignedOn(input?.signedOn, now.toZonedDateTimeISO('UTC').toPlainDate());
  if (signedOn === null) fields.push({ path: 'signedOn', code: 'value' });
  const file = input?.file;
  if (typeof file !== 'string' || file.length === 0 || !BASE64.test(file)) {
    fields.push({ path: 'file', code: 'value' });
  } else if (file.length > MAX_SIGN_OFF_BASE64_LENGTH) {
    fields.push({ path: 'file', code: 'too-large' });
  }
  if (fields.length > 0 || lawyerName === null || signedOn === null || typeof file !== 'string') {
    return err({ code: 'validation.failed', fields });
  }
  /** The English to sign, when it is still what the admin was shown. Runs outside any unit. */
  const shown = async (): Promise<Result<SignedEnglish, GateFailure>> => {
    const english = legalEnglishOf(await deps.legalPages.read(context));
    if (english === null) return err({ code: 'languages.legal-pages-unavailable' });
    const pages = toSign(english);
    if (pages === null) return err({ code: 'languages.legal-english-missing' });
    return legalVersionOf(english) === legalVersion
      ? ok(pages)
      : err({ code: 'languages.legal-english-changed' });
  };

  // The pages must be ready for a lawyer before any file is stored.
  const ready = await shown();
  if (!ready.ok) {
    logOutcome(context, 'legal-sign-off', null, ready.error.code);
    return ready;
  }

  const bytes = Buffer.from(file, 'base64');
  if (bytes.length > MAX_SIGN_OFF_FILE_BYTES) {
    return err({ code: 'validation.failed', fields: [{ path: 'file', code: 'too-large' }] });
  }
  const id = deps.ids.next<'LegalSignOff'>();
  const stored = await deps.files.store(context.market, id, bytes);
  if (!stored.ok) {
    logOutcome(context, 'legal-sign-off', null, stored.error.code);
    return stored;
  }
  // A page may have been published while the file was stored: then nothing is written. One published
  // after this read leaves a row for the old content, which the gate shows as changed.
  const pages = await shown();
  if (!pages.ok) {
    logOutcome(context, 'legal-sign-off', null, pages.error.code);
    return pages;
  }
  const result = await deps.unitOfWork.run<LegalSignOffView, GateFailure>(
    context.market,
    async () => {
      const record: LegalSignOffRecord = {
        id,
        lawyerName,
        signedOn,
        pages: pages.value,
        fileKey: stored.value.key,
        fileSha256: stored.value.sha256,
        fileSize: stored.value.size,
        createdAt: now,
        createdBy: adminId,
      };
      await deps.signOffs.addLegal(context.market, record);
      await deps.audit.record(
        context,
        SiteLegalSignOffAdded.entry(id, { after: { pages: LEGAL_PAGES } }),
      );
      return ok(signOffView(record));
    },
  );
  logOutcome(context, 'legal-sign-off', null, result.ok ? 'added' : result.error.code);
  return result;
}

export interface SignOffFileView {
  readonly bytes: Buffer;
}

/** The approval file of one sign-off of the Market's legal pages (the caller holds the view key). */
export async function readLegalSignOffFile(
  deps: GateDependencies,
  context: CallContext,
  input: { readonly id?: unknown },
): Promise<Result<SignOffFileView, GateFailure>> {
  const id = input?.id;
  if (typeof id !== 'string' || !UUID.test(id)) {
    return err({ code: 'validation.failed', fields: [{ path: 'id', code: 'value' }] });
  }
  const found = await deps.unitOfWork.run<LegalSignOffRecord, GateFailure>(
    context.market,
    async () => {
      const signOff = await deps.signOffs.findLegal(context.market, id as Id<'LegalSignOff'>);
      return signOff === null ? err({ code: 'languages.sign-off-not-found' }) : ok(signOff);
    },
    { readOnly: true },
  );
  if (!found.ok) return found;
  let bytes: Buffer | null;
  try {
    bytes = await deps.files.read(found.value.fileKey);
  } catch {
    return err({ code: 'file.storage-unavailable' });
  }
  if (bytes === null) return err({ code: 'languages.sign-off-not-found' });
  return ok({ bytes });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// ---- the native reviewer's sign-off ----------------------------------------------------------

/**
 * A native reviewer signs a language off, once, before or after its first publish: the review is not
 * required for a publish (ADR-0068 decision 5). The signer may not publish that language, and who
 * published it may not sign.
 */
export async function signNativeReview(
  deps: GateDependencies,
  context: CallContext,
  input: { readonly language?: unknown },
): Promise<Result<{ readonly signedAt: Temporal.Instant }, GateFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const language = languageOf(deps, context, input?.language);
  if (!language.ok) return language;
  // The sign-off speaks for the whole site in the language: a translator of a panel gives none.
  const access = await deps.translators.accessOf(context);
  if (!allowsLanguage(access, language.value) || !allowsSite(access)) {
    return err({ code: 'access.denied' });
  }
  const now = deps.clock.now();
  const result = await deps.unitOfWork.run<{ readonly signedAt: Temporal.Instant }, GateFailure>(
    context.market,
    async () => {
      const row = await deps.languages.find(context.market, language.value);
      if (row === null) return err({ code: 'languages.not-found' });
      // Held first: no publish of the language runs beside this, so one person is never both.
      if (!(await deps.languages.hold(context.market, row.id, row.version))) {
        return err({ code: 'languages.conflict' });
      }
      if (await deps.languages.publishedBy(context.market, language.value, adminId)) {
        return err({ code: 'languages.publisher-cannot-sign' });
      }
      const added = await deps.signOffs.addNativeReview(context.market, {
        id: deps.ids.next<'NativeReview'>(),
        languageId: row.id,
        language: language.value,
        reviewer: adminId,
        signedAt: now,
      });
      if (!added) return err({ code: 'languages.native-review-done' });
      await deps.audit.record(
        context,
        NativeReviewSigned.entry(row.id, {
          after: { language: language.value as SupportedLanguageCode },
        }),
      );
      return ok({ signedAt: now });
    },
  );
  logOutcome(context, 'native-review', language.value, result.ok ? 'signed' : result.error.code);
  return result;
}

/** Ids and codes only: never a name. No language: the sign-off of the whole site's legal pages. */
function logOutcome(
  context: CallContext,
  action: string,
  language: string | null,
  outcome: string,
): void {
  logger.log({
    msg: `languages.${action}`,
    outcome,
    ...(language === null ? {} : { language }),
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}
