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
import { LegalSignOffAdded, NativeReviewSigned } from '../domain/audit';
import {
  evaluateGate,
  isLegalPage,
  LEGAL_PAGES,
  legalPagePrefix,
  type FixedListCount,
  type GateAnswer,
  type GateCheck,
  type GateProgress,
  type LegalPage,
  type LegalPageStatus,
} from '../domain/publish-gate';
import { supportedLanguage, type SupportedLanguageCode } from '../domain/supported-languages';
import { allowsLanguage, allowsSite } from '../domain/translator-scope';
import type { KeyKind } from '../domain/translation';
import { adminAccountId, type FieldIssue } from './languages-flow';
import type { BuyerLanguageCounter } from './ports/buyer-language-count';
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
import type {
  TranslationKeyRecord,
  TranslationRecord,
  TranslationRepository,
} from './ports/translation.repository';

// The full publish gate of a buyer language (ADR-0057 decision 7; language module design 5.2,
// build phase 10): the six checks, the lawyer's sign-off of each legal page (name, date, approval
// file, voided when the page's English changes) and the native reviewer's one-time sign-off. The
// gate is read again on the server when a language is published.

const logger = new Logger('LanguageGateFlow');

export interface GateDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly languages: MarketLanguageRepository;
  readonly translations: TranslationRepository;
  readonly signOffs: SignOffRepository;
  readonly files: SignOffFiles;
  readonly fixedLists: FixedListsReader;
  readonly buyers: BuyerLanguageCounter;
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
  /** The legal page has no English yet: there is nothing for a lawyer to sign. */
  | { readonly code: 'languages.legal-english-missing' }
  /** Some text of the legal page is not Reviewed in the language yet. */
  | { readonly code: 'languages.legal-translation-incomplete' }
  /** The language is already signed off by a native reviewer, or was published before. */
  | { readonly code: 'languages.native-review-done' }
  | SignOffFileRefusal
  | { readonly code: 'access.unavailable' };

// ---- the gate --------------------------------------------------------------------------------

/** The fingerprint of a legal page's English: all its active keys and their English. */
export function legalEnglishOf(
  keys: readonly TranslationKeyRecord[],
): Readonly<Record<LegalPage, string | null>> {
  const out = {} as Record<LegalPage, string | null>;
  for (const page of LEGAL_PAGES) {
    const prefix = legalPagePrefix(page);
    const ofPage = keys
      .filter((k) => k.state === 'active' && k.key.startsWith(prefix))
      .map((k) => `${k.key}=${k.fingerprint}`)
      .sort();
    out[page] = ofPage.length === 0 ? null : fingerprintOf(ofPage.join('\n'));
  }
  return out;
}

/**
 * The fingerprint of a language's current Reviewed text of each legal page: every active key of the
 * page with the fingerprint of its Reviewed text (a key with no Reviewed text counts as empty). A
 * later edit of any text of the page changes it, so the sign-off made against it no longer counts.
 */
export function legalTranslationOf(
  keys: readonly TranslationKeyRecord[],
  translations: readonly TranslationRecord[],
): Readonly<Record<LegalPage, string>> {
  const reviewed = new Map(
    translations.filter((t) => t.status === 'reviewed').map((t) => [t.key, t.text]),
  );
  const out = {} as Record<LegalPage, string>;
  for (const page of LEGAL_PAGES) {
    const prefix = legalPagePrefix(page);
    const ofPage = keys
      .filter((k) => k.state === 'active' && k.key.startsWith(prefix))
      .map((k) => {
        const text = reviewed.get(k.key);
        return `${k.key}=${text === undefined ? '-' : fingerprintOf(text)}`;
      })
      .sort();
    out[page] = fingerprintOf(ofPage.join('\n'));
  }
  return out;
}

interface GateRead {
  readonly row: MarketLanguageRecord;
  readonly answer: GateAnswer;
  readonly legal: readonly LegalSignOffRecord[];
  readonly legalEnglish: Readonly<Record<LegalPage, string | null>>;
  readonly native: NativeReviewRecord | null;
}

/** What every legal page's keys start with. */
const LEGAL_PREFIX = 'legal.';
/** Keys named in one statement. */
const KEYS_PER_READ = 500;

/** The active keys of the legal pages with the language's texts of them. */
async function readLegalTexts(
  deps: GateDependencies,
  market: MarketContext,
  language: string,
  keys: readonly TranslationKeyRecord[],
): Promise<readonly TranslationRecord[]> {
  const texts: TranslationRecord[] = [];
  for (let from = 0; from < keys.length; from += KEYS_PER_READ) {
    const names = keys.slice(from, from + KEYS_PER_READ).map((key) => key.key);
    texts.push(...(await deps.translations.findMany(market, language, names)));
  }
  return texts;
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
 * Reads everything the gate of each language needs: the fixed-list counts first (other modules,
 * outside any unit), then the languages, the counts of their texts, the texts of the legal pages and
 * the sign-offs in one read-only unit. The database counts: no text but a legal page's is read. A
 * language the Market has not added is not in the answer.
 */
async function readGates(
  deps: GateDependencies,
  market: MarketContext,
  languages: readonly string[],
): Promise<Result<ReadonlyMap<string, GateRead>, GateFailure>> {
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
      const legalKeys = (await deps.translations.keysWithPrefix(market, LEGAL_PREFIX)).filter(
        (key) => key.state === 'active',
      );
      const legalEnglish = legalEnglishOf(legalKeys);
      const { claimsJudged } = await deps.translations.syncState(market);
      const release = deps.manifest.current().release;
      for (const row of added) {
        const { language } = row;
        const legal = await deps.signOffs.newestLegal(market, row.id);
        const native = await deps.signOffs.nativeReview(market, row.id);
        const answer = evaluateGate({
          siteText: siteText(language),
          buyerEmails: buyerEmails(language),
          expectedLists: deps.fixedLists.expectedLists,
          fixedLists: lists.get(language) ?? null,
          claimWordsCovered: supportedLanguage(language)?.claimWordsCovered ?? false,
          claimsJudged: claimsJudged !== null && claimsJudged >= release,
          legalEnglish,
          legalTranslation: legalTranslationOf(
            legalKeys,
            await readLegalTexts(deps, market, language, legalKeys),
          ),
          legalSignOffs: legal,
          nativeReviewSigned: native !== null,
          everPublished: row.firstPublishedAt !== null,
        });
        reads.set(language, { row, answer, legal, legalEnglish, native });
      }
      return ok(reads);
    },
    { readOnly: true },
  );
}

/** The gate of one language; null when the Market has not added it. */
async function readGate(
  deps: GateDependencies,
  market: MarketContext,
  language: string,
): Promise<Result<GateRead | null, GateFailure>> {
  const reads = await readGates(deps, market, [language]);
  return reads.ok ? ok(reads.value.get(language) ?? null) : reads;
}

const answerOf = ({ answer, native }: GateRead): PublishGateAnswer => ({
  ready: answer.ready,
  checksLeft: answer.checksLeft,
  nativeReviewer: native?.reviewer ?? null,
});

/** The gate the publish use case asks again on the server (replaces the phase 3 pending gate). */
export class StorePublishGate implements PublishGate {
  constructor(private readonly deps: GateDependencies) {}

  async check(context: CallContext, language: string): Promise<PublishGateAnswer> {
    const read = await readGate(this.deps, context.market, language);
    if (!read.ok || read.value === null) return { ready: false, checksLeft: 1 };
    return answerOf(read.value);
  }

  async checkMany(
    context: CallContext,
    languages: readonly string[],
  ): Promise<ReadonlyMap<string, PublishGateAnswer>> {
    const reads = await readGates(this.deps, context.market, languages);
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
    /** The newest sign-off, even one the English has since voided. */
    readonly signOff: LegalSignOffView | null;
  }[];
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
  const read = await readGate(deps, context.market, language.value);
  if (!read.ok) return read;
  if (read.value === null) return err({ code: 'languages.not-found' });
  const { row, answer, legal, native } = read.value;
  const actor = context.actor;
  const me = actor.kind === 'authenticated' ? actor.accountId : null;
  const newest = new Map(legal.map((signOff) => [signOff.page, signOff]));
  return ok({
    language: row.language,
    state: row.state,
    version: row.version,
    ready: answer.ready,
    checksLeft: answer.checksLeft,
    checks: answer.checks,
    fixedLists: answer.fixedLists,
    legalPages: answer.legalPages.map(({ page, status }) => {
      const signOff = newest.get(page);
      return {
        page,
        status,
        signOff:
          signOff === undefined
            ? null
            : {
                id: signOff.id,
                lawyerName: signOff.lawyerName,
                signedOn: signOff.signedOn,
                createdAt: signOff.createdAt,
                fileSize: signOff.fileSize,
              },
      };
    }),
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

export interface AddLegalSignOffInput {
  readonly language?: unknown;
  readonly page?: unknown;
  readonly lawyerName?: unknown;
  /** YYYY-MM-DD: the date on the lawyer's approval. */
  readonly signedOn?: unknown;
  /** The approval file (a PDF), base64. */
  readonly file?: unknown;
}

/**
 * An admin records a lawyer's sign-off of one legal page's translation (design 5.2, "Add
 * sign-off"). The page must have English and every text of it Reviewed in the language. The file
 * is stored first (outside the unit; a file whose row is never written is left for a sweep), then
 * the row with the page's current English fingerprint and an audit row in one unit.
 */
export async function addLegalSignOff(
  deps: GateDependencies,
  context: CallContext,
  input: AddLegalSignOffInput,
): Promise<Result<LegalSignOffView, GateFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: FieldIssue[] = [];
  const language = languageOf(deps, context, input?.language);
  if (!language.ok) {
    if (language.error.code === 'validation.failed') fields.push(...language.error.fields);
  }
  if (!isLegalPage(input?.page)) fields.push({ path: 'page', code: 'value' });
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
  if (
    fields.length > 0 ||
    !language.ok ||
    lawyerName === null ||
    signedOn === null ||
    typeof file !== 'string'
  ) {
    return err({ code: 'validation.failed', fields });
  }
  const page = input.page as LegalPage;

  // The page must be ready for a lawyer before any file is stored.
  const ready = await deps.unitOfWork.run<
    {
      readonly row: MarketLanguageRecord;
      readonly english: string;
      readonly translation: string;
    },
    GateFailure
  >(
    context.market,
    async () => {
      const row = await deps.languages.find(context.market, language.value);
      if (row === null) return err({ code: 'languages.not-found' });
      const keys = (
        await deps.translations.keysWithPrefix(context.market, legalPagePrefix(page))
      ).filter((k) => k.state === 'active');
      const english = legalEnglishOf(keys)[page];
      if (english === null) return err({ code: 'languages.legal-english-missing' });
      const texts = await readLegalTexts(deps, context.market, language.value, keys);
      const reviewed = new Set(texts.filter((t) => t.status === 'reviewed').map((t) => t.key));
      if (!keys.every((k) => reviewed.has(k.key))) {
        return err({ code: 'languages.legal-translation-incomplete' });
      }
      return ok({ row, english, translation: legalTranslationOf(keys, texts)[page] });
    },
    { readOnly: true },
  );
  if (!ready.ok) {
    logOutcome(context, 'legal-sign-off', language.value, ready.error.code);
    return ready;
  }

  const bytes = Buffer.from(file, 'base64');
  if (bytes.length > MAX_SIGN_OFF_FILE_BYTES) {
    return err({ code: 'validation.failed', fields: [{ path: 'file', code: 'too-large' }] });
  }
  const id = deps.ids.next<'LegalSignOff'>();
  const stored = await deps.files.store(context.market, id, bytes);
  if (!stored.ok) {
    logOutcome(context, 'legal-sign-off', language.value, stored.error.code);
    return stored;
  }
  const record: LegalSignOffRecord = {
    id,
    languageId: ready.value.row.id,
    language: language.value,
    page,
    lawyerName,
    signedOn,
    englishFingerprint: ready.value.english,
    translationFingerprint: ready.value.translation,
    fileKey: stored.value.key,
    fileSha256: stored.value.sha256,
    fileSize: stored.value.size,
    createdAt: now,
    createdBy: adminId,
  };
  const result = await deps.unitOfWork.run<LegalSignOffView, GateFailure>(
    context.market,
    async () => {
      // The language may have been removed meanwhile (a Draft): then nothing is written.
      const row = await deps.languages.find(context.market, language.value);
      if (row === null || row.id !== record.languageId) {
        return err({ code: 'languages.not-found' });
      }
      await deps.signOffs.addLegal(context.market, record);
      await deps.audit.record(
        context,
        LegalSignOffAdded.entry(row.id, {
          after: { language: language.value as SupportedLanguageCode, page },
        }),
      );
      return ok({
        id: record.id,
        lawyerName: record.lawyerName,
        signedOn: record.signedOn,
        createdAt: record.createdAt,
        fileSize: record.fileSize,
      });
    },
  );
  logOutcome(context, 'legal-sign-off', language.value, result.ok ? 'added' : result.error.code);
  return result;
}

export interface SignOffFileView {
  readonly bytes: Buffer;
  readonly page: LegalPage;
  readonly language: string;
}

/** The approval file of one sign-off of an added language (the caller holds the view key). */
export async function readLegalSignOffFile(
  deps: GateDependencies,
  context: CallContext,
  input: { readonly language?: unknown; readonly id?: unknown },
): Promise<Result<SignOffFileView, GateFailure>> {
  const language = languageOf(deps, context, input?.language);
  if (!language.ok) return language;
  const id = input?.id;
  if (typeof id !== 'string' || !UUID.test(id)) {
    return err({ code: 'validation.failed', fields: [{ path: 'id', code: 'value' }] });
  }
  const found = await deps.unitOfWork.run<LegalSignOffRecord, GateFailure>(
    context.market,
    async () => {
      const signOff = await deps.signOffs.findLegal(context.market, id as Id<'LegalSignOff'>);
      if (signOff === null || signOff.language !== language.value) {
        return err({ code: 'languages.sign-off-not-found' });
      }
      return ok(signOff);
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
  return ok({ bytes, page: found.value.page, language: found.value.language });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// ---- the native reviewer's sign-off ----------------------------------------------------------

/**
 * A native reviewer signs a language off, once, before its first publish (design 6.2). The signer
 * may not publish that language (the publish use case refuses them).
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
      if (row.firstPublishedAt !== null) return err({ code: 'languages.native-review-done' });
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

/** Ids and codes only: never a name. */
function logOutcome(context: CallContext, action: string, language: string, outcome: string): void {
  logger.log({
    msg: `languages.${action}`,
    outcome,
    language,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}
