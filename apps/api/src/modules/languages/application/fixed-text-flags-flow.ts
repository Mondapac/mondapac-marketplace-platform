import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, MarketContext, Result } from '@mondapac/shared-kernel';
import { fingerprintOf } from '@mondapac/translation-kit';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import {
  FIXED_LISTS,
  type FixedListName,
  type FixedListText,
} from '../../../platform/languages/fixed-list-coverage';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { FixedTextsFlagged, FixedTextsHumanReviewed } from '../domain/audit';
import type { SupportedLanguageCode } from '../domain/supported-languages';
import { allowsLanguage, allowsSite } from '../domain/translator-scope';
import { adminAccountId, type FieldIssue } from './languages-flow';
import type { FixedListsReader } from './ports/fixed-lists';
import type { FixedTextFlagRepository } from './ports/fixed-text-flags';
import type { MarketDefaultLanguage } from './ports/market-default-language';
import type { MarketLanguageRepository } from './ports/market-language.repository';
import type { TranslatorAccessReader } from './ports/translator-access';

// The flag "Needs human review" on the names of the fixed lists: categories, attributes, their values, tags
// and certificate types (ADR-0068 decision 5; owner decision of 30 Dec 2026). The names live in the modules
// that own them, where a save is live at once and has no Draft. So the flag lives here, for the words it was
// set on: when an admin writes other words the flag has no name left, and no owner has to tell this module.
// It stops nothing.

const logger = new Logger('FixedTextFlagsFlow');

export interface FixedTextFlagsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly languages: MarketLanguageRepository;
  readonly flags: FixedTextFlagRepository;
  readonly fixedLists: FixedListsReader;
  readonly translators: TranslatorAccessReader;
  readonly defaults: MarketDefaultLanguage;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

export type FixedTextFlagsFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] }
  /** The Market has not added the language (the default language has no translations). */
  | { readonly code: 'languages.not-found' }
  /** The language or a flag of these names changed at the same moment: try again. */
  | { readonly code: 'languages.conflict' }
  /** An owner of the lists is not bound or could not be read. */
  | { readonly code: 'languages.fixed-lists-unavailable' }
  /** The flagged names of the list are not the ones the person read: they look again. */
  | { readonly code: 'languages.fixed-texts-changed' };

export interface FixedTextFlagsView {
  readonly language: string;
  readonly lists: readonly {
    readonly list: FixedListName;
    readonly translated: number;
    readonly flagged: number;
    /** Names the flagged words as they were read, to send with "Mark as reviewed"; null for none. */
    readonly digest: string | null;
  }[];
  /** The flagged names, list by list. */
  readonly texts: readonly Omit<FixedListText, 'flagKey'>[];
}

const hashOf = (text: FixedListText): string => fingerprintOf(text.name);

/** One value for a set of names and their words. */
const digestOf = (texts: readonly FixedListText[]): string | null =>
  texts.length === 0
    ? null
    : fingerprintOf(
        texts
          .map((text) => `${text.ref}=${hashOf(text)}`)
          .sort()
          .join('\n'),
      );

/** The flags of a language: `flagKey` to the fingerprint of the flagged words. */
type FlagMap = ReadonlyMap<string, string>;

const flagsOf = async (
  deps: FixedTextFlagsDependencies,
  market: MarketContext,
  language: string,
): Promise<FlagMap> =>
  new Map((await deps.flags.list(market, language)).map((flag) => [flag.ref, flag.textHash]));

/** The names whose words are the ones that were flagged. */
async function flaggedOf(
  deps: FixedTextFlagsDependencies,
  market: MarketContext,
  language: string,
  names: readonly FixedListText[],
): Promise<readonly FixedListText[]> {
  const flags = await flagsOf(deps, market, language);
  return names.filter((text) => flags.get(text.flagKey) === hashOf(text));
}

const invalid = (path: string, code: string): FixedTextFlagsFailure => ({
  code: 'validation.failed',
  fields: [{ path, code }],
});

const isList = (value: unknown): value is FixedListName =>
  (FIXED_LISTS as readonly unknown[]).includes(value);

interface NamesRead {
  readonly language: string;
  readonly names: readonly FixedListText[];
  /** The flags as they were before the names were read. */
  readonly before: FlagMap;
}

/** The names of the lists in an added language, read outside any unit; the default has none. */
async function namesIn(
  deps: FixedTextFlagsDependencies,
  context: CallContext,
  language: unknown,
): Promise<Result<NamesRead, FixedTextFlagsFailure>> {
  if (typeof language !== 'string' || !/^[a-z]{2,3}$/.test(language)) {
    return err(invalid('language', 'value'));
  }
  const { market } = context;
  const original = deps.defaults.defaultLanguage(market);
  const added = await deps.unitOfWork.run<FlagMap | null, never>(
    market,
    async () =>
      ok(
        (await deps.languages.find(market, language)) === null
          ? null
          : await flagsOf(deps, market, language),
      ),
    { readOnly: true },
  );
  if (!added.ok || added.value === null || language === original) {
    return err({ code: 'languages.not-found' });
  }
  const names = await deps.fixedLists.names(market, language, original);
  if (names === null) return err({ code: 'languages.fixed-lists-unavailable' });
  return ok({ language, names, before: added.value });
}

/** `languages.view-fixed-text-flags`: per list how many names wait for a specialist, and which. */
export async function viewFixedTextFlags(
  deps: FixedTextFlagsDependencies,
  context: CallContext,
  input: { readonly language?: unknown },
): Promise<Result<FixedTextFlagsView, FixedTextFlagsFailure>> {
  const read = await namesIn(deps, context, input?.language);
  if (!read.ok) return read;
  const { language, names } = read.value;
  return deps.unitOfWork.run<FixedTextFlagsView, FixedTextFlagsFailure>(
    context.market,
    async () => {
      const flagged = await flaggedOf(deps, context.market, language, names);
      return ok({
        language,
        lists: FIXED_LISTS.map((list) => {
          const own = flagged.filter((text) => text.list === list);
          return {
            list,
            translated: names.filter((text) => text.list === list).length,
            flagged: own.length,
            digest: digestOf(own),
          };
        }),
        texts: FIXED_LISTS.flatMap((list) =>
          flagged
            .filter((text) => text.list === list)
            .map(({ ref, name, original }) => ({ list, ref, name, original })),
        ),
      });
    },
    { readOnly: true },
  );
}

/** Who may set and take off flags: a person who approves the site's texts in the language. */
async function reviewerAccess(
  deps: FixedTextFlagsDependencies,
  context: CallContext,
  language: unknown,
): Promise<FixedTextFlagsFailure | null> {
  if (adminAccountId(context) === null) return { code: 'access.denied' };
  const access = await deps.translators.accessOf(context);
  return typeof language === 'string' && (!allowsLanguage(access, language) || !allowsSite(access))
    ? { code: 'access.denied' }
    : null;
}

export interface FlagFixedTextsInput {
  readonly language?: unknown;
  readonly list?: unknown;
}

/** `languages.flag-fixed-texts`: every name of one list in the language gets the flag, after a file of AI drafts. */
export async function flagFixedTexts(
  deps: FixedTextFlagsDependencies,
  context: CallContext,
  input: FlagFixedTextsInput,
): Promise<Result<{ readonly flagged: number }, FixedTextFlagsFailure>> {
  const denied = await reviewerAccess(deps, context, input?.language);
  if (denied !== null) return err(denied);
  const { list } = input;
  if (!isList(list)) return err(invalid('list', 'value'));
  const read = await namesIn(deps, context, input.language);
  if (!read.ok) return read;
  const names = read.value.names.filter((text) => text.list === list);
  return writeFlags(deps, context, read.value, names, list);
}

/**
 * `languages.flag-fixed-texts-system`: the names that a load of AI drafts has just written, by ref. Called
 * once per load: a second call would flag again what a person has reviewed since.
 */
export async function flagFixedTextRefs(
  deps: FixedTextFlagsDependencies,
  context: CallContext,
  input: { readonly language: string; readonly refs: readonly string[] },
): Promise<
  Result<{ readonly flagged: number; readonly unknown: readonly string[] }, FixedTextFlagsFailure>
> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  const read = await namesIn(deps, context, input.language);
  if (!read.ok) return read;
  const wanted = new Set(input.refs);
  const names = read.value.names.filter((text) => wanted.has(text.ref));
  const written = await writeFlags(deps, context, read.value, names, null);
  if (!written.ok) return written;
  const known = new Set(names.map((text) => text.ref));
  return ok({
    flagged: written.value.flagged,
    unknown: [...wanted].filter((ref) => !known.has(ref)),
  });
}

async function writeFlags(
  deps: FixedTextFlagsDependencies,
  context: CallContext,
  { language, before }: NamesRead,
  names: readonly FixedListText[],
  /** Null when the names are of several lists. */
  list: FixedListName | null,
): Promise<Result<{ readonly flagged: number }, FixedTextFlagsFailure>> {
  const { market } = context;
  const result = await deps.unitOfWork.run<{ readonly flagged: number }, FixedTextFlagsFailure>(
    market,
    async () => {
      const row = await deps.languages.find(market, language);
      if (row === null) return err({ code: 'languages.not-found' });
      // Held first: a flag of newer words, written beside this, is seen here or waits.
      if (!(await deps.languages.hold(market, row.id, row.version))) {
        return err({ code: 'languages.conflict' });
      }
      // A flag that moved since the names were read is of words that this call has not seen.
      const now = await flagsOf(deps, market, language);
      if (names.some(({ flagKey }) => now.get(flagKey) !== before.get(flagKey))) {
        return err({ code: 'languages.conflict' });
      }
      if (names.length === 0) return ok({ flagged: 0 });
      await deps.flags.put(
        market,
        language,
        names.map((text) => ({ ref: text.flagKey, textHash: hashOf(text) })),
        deps.clock.now(),
      );
      await deps.audit.record(
        context,
        FixedTextsFlagged.entry(row.id, {
          after: {
            language: language as SupportedLanguageCode,
            list,
            count: names.length,
          },
        }),
      );
      return ok({ flagged: names.length });
    },
  );
  logOutcome(context, 'languages.flag-fixed-texts', language, result);
  return result;
}

export interface MarkFixedTextsReviewedInput extends FlagFixedTextsInput {
  /** The `digest` of the list as the person read it. */
  readonly digest?: unknown;
}

/** `languages.mark-fixed-texts-reviewed`: a person read the flagged names of one list; their words stay and the flags go. */
export async function markFixedTextsReviewed(
  deps: FixedTextFlagsDependencies,
  context: CallContext,
  input: MarkFixedTextsReviewedInput,
): Promise<Result<{ readonly marked: number }, FixedTextFlagsFailure>> {
  const denied = await reviewerAccess(deps, context, input?.language);
  if (denied !== null) return err(denied);
  const { list, digest } = input;
  if (!isList(list)) return err(invalid('list', 'value'));
  if (typeof digest !== 'string' || !/^[0-9a-f]{12}$/.test(digest)) {
    return err(invalid('digest', 'value'));
  }
  const read = await namesIn(deps, context, input.language);
  if (!read.ok) return read;
  const { language } = read.value;
  const { market } = context;
  const names = read.value.names.filter((text) => text.list === list);
  const result = await deps.unitOfWork.run<{ readonly marked: number }, FixedTextFlagsFailure>(
    market,
    async () => {
      const row = await deps.languages.find(market, language);
      if (row === null) return err({ code: 'languages.not-found' });
      // Held first: a flag of newer words, written beside this, is seen here or waits.
      if (!(await deps.languages.hold(market, row.id, row.version))) {
        return err({ code: 'languages.conflict' });
      }
      const flagged = await flaggedOf(deps, market, language, names);
      if (digestOf(flagged) !== digest) return err({ code: 'languages.fixed-texts-changed' });
      await deps.flags.remove(
        market,
        language,
        flagged.map((text) => text.flagKey),
      );
      await deps.audit.record(
        context,
        FixedTextsHumanReviewed.entry(row.id, {
          after: { language: language as SupportedLanguageCode, list, count: flagged.length },
        }),
      );
      return ok({ marked: flagged.length });
    },
  );
  logOutcome(context, 'languages.mark-fixed-texts-reviewed', language, result);
  return result;
}

function logOutcome(
  context: CallContext,
  msg: string,
  language: string,
  result: Result<object, { readonly code: string }>,
): void {
  logger.log({
    msg,
    outcome: result.ok ? 'done' : result.error.code,
    language,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}
