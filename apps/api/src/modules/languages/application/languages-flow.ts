import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { StepUpRefusal } from '../../../platform/authz';
import type { ContentLanguage } from '../../../platform/languages/content-languages';
import { MarketLanguageAdded, MarketLanguageStateChanged } from '../domain/audit';
import {
  LanguageAdded,
  LanguagePublished,
  LanguageRemoved,
  LanguageTurnedOff,
} from '../domain/events';
import {
  nextState,
  parseReason,
  type LanguageHistoryState,
  type LanguageState,
  type LanguageTransition,
} from '../domain/market-language';
import { isOwnerOrder, type DecidedBy, type OwnerOrder } from '../domain/owner-order';
import { parseSurface } from '../domain/surfaces';
import {
  SUPPORTED_LANGUAGES,
  supportedLanguage,
  type SupportedLanguage,
  type SupportedLanguageCode,
} from '../domain/supported-languages';
import { LANGUAGES_PUBLISH_STEP_UP } from '../contracts/step-up';
import type { LanguagesDependencies } from './languages-dependencies';
import type {
  MarketLanguageHistoryEntry,
  MarketLanguageRecord,
} from './ports/market-language.repository';

// The Market's buyer languages (ADR-0057 decisions 5 to 7). Every change is refused in an acting-as
// session, checks the version the admin saw (a stale change is refused and spends nothing), writes
// the row and an insert-only history row, an audit row and one event, all in one unit.

const logger = new Logger('LanguagesFlow');

export interface FieldIssue {
  readonly path: string;
  readonly code: string;
}

export type LanguagesFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] }
  /** The Market has no such added language (the default language is never a row). */
  | { readonly code: 'languages.not-found' }
  /** Another admin changed the language first, or added it first; the page reloads. */
  | { readonly code: 'languages.conflict' }
  /** The transition is not allowed from the language's state. */
  | { readonly code: 'languages.state-invalid' }
  /** The publish gate is not green; checked again on the server before any code is spent. */
  | { readonly code: 'languages.gate-not-ready'; readonly checksLeft: number }
  /** The admin signed the language off as its native reviewer: another admin publishes it. */
  | { readonly code: 'languages.native-reviewer-cannot-publish' }
  /** No native reader reviewed the language, and the request does not say that it goes on without. */
  | { readonly code: 'languages.native-review-missing' }
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
    }
  | { readonly code: 'access.unavailable' };

/** One language as Settings › Languages shows it. */
export interface MarketLanguageView {
  readonly code: string;
  /** Null for a default language the registry does not list (a test Market's). */
  readonly nativeName: string | null;
  readonly englishName: string | null;
  readonly direction: 'ltr' | 'rtl' | null;
  readonly state: LanguageState;
  /** True for the Market's default language: always Published, never changed. */
  readonly isDefault: boolean;
  /** 0 for the default language. */
  readonly version: number;
  readonly everPublished: boolean;
  readonly addedAt: Temporal.Instant | null;
  readonly updatedAt: Temporal.Instant | null;
}

/** A registry language the Market may still add. */
export interface AddableLanguageView {
  readonly code: string;
  readonly nativeName: string;
  readonly englishName: string;
  readonly direction: 'ltr' | 'rtl';
}

export interface MarketLanguagesView {
  readonly defaultLanguage: string;
  /** The default language first, then the added ones in registry order. */
  readonly languages: readonly MarketLanguageView[];
  readonly addable: readonly AddableLanguageView[];
}

export interface LanguageChangeView {
  readonly language: MarketLanguageView | null;
}

const isActingAs = (context: CallContext): boolean => {
  const actor = context.actor;
  if (!Object.hasOwn(actor, 'actingAs')) return false;
  const marker = (actor as { readonly actingAs?: unknown }).actingAs;
  return marker !== null && marker !== undefined;
};

/** An admin session that is not acting as someone else. */
export function adminAccountId(context: CallContext): Id<'Account'> | null {
  const actor = context.actor;
  if (actor.kind !== 'authenticated' || actor.population !== 'admin') return null;
  return isActingAs(context) ? null : actor.accountId;
}

/**
 * Who a change is by: the admin of the session, or the owner's order, which only the system carries out
 * (the languages that come with a release). Null: neither, so the change is refused.
 */
export function deciderOf(context: CallContext, order: OwnerOrder | undefined): DecidedBy | null {
  if (order === undefined) return adminAccountId(context);
  return context.actor.kind === 'system' ? order : null;
}

export const registryOrder = (code: string): number => {
  const index = SUPPORTED_LANGUAGES.findIndex((entry) => entry.code === code);
  return index === -1 ? SUPPORTED_LANGUAGES.length : index;
};

function viewOf(record: MarketLanguageRecord): MarketLanguageView {
  const entry = supportedLanguage(record.language);
  return {
    code: record.language,
    nativeName: entry?.nativeName ?? null,
    englishName: entry?.englishName ?? null,
    direction: entry?.direction ?? null,
    state: record.state,
    isDefault: false,
    version: record.version,
    everPublished: record.firstPublishedAt !== null,
    addedAt: record.addedAt,
    updatedAt: record.updatedAt,
  };
}

function defaultView(code: string): MarketLanguageView {
  const entry = supportedLanguage(code);
  return {
    code,
    nativeName: entry?.nativeName ?? null,
    englishName: entry?.englishName ?? null,
    direction: entry?.direction ?? null,
    state: 'published',
    isDefault: true,
    version: 0,
    everPublished: true,
    addedAt: null,
    updatedAt: null,
  };
}

const addableOf = (entry: SupportedLanguage): AddableLanguageView => ({
  code: entry.code,
  nativeName: entry.nativeName,
  englishName: entry.englishName,
  direction: entry.direction,
});

/** The Market's languages for Settings › Languages (the caller holds the view key). */
export async function viewMarketLanguages(
  deps: Pick<LanguagesDependencies, 'unitOfWork' | 'languages' | 'defaults'>,
  context: CallContext,
): Promise<Result<MarketLanguagesView, LanguagesFailure>> {
  const defaultLanguage = deps.defaults.defaultLanguage(context.market);
  const read = await deps.unitOfWork.run<readonly MarketLanguageRecord[], LanguagesFailure>(
    context.market,
    async () => ok(await deps.languages.list(context.market)),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const rows = read.value
    .filter((row) => row.language !== defaultLanguage)
    .slice()
    .sort((a, b) => registryOrder(a.language) - registryOrder(b.language));
  const present = new Set([defaultLanguage, ...rows.map((row) => row.language)]);
  return ok({
    defaultLanguage,
    languages: [defaultView(defaultLanguage), ...rows.map(viewOf)],
    addable: SUPPORTED_LANGUAGES.filter((entry) => !present.has(entry.code)).map(addableOf),
  });
}

/**
 * The Market's languages as a page that keeps a text per language shows them: `languages` as
 * {@link viewMarketLanguages} lists them, and each language that is `writable` without a row (the
 * Market file lists it) as a Draft. The default language first, then registry order.
 */
export function contentLanguagesOf(
  languages: readonly MarketLanguageView[],
  writable: readonly string[],
): readonly ContentLanguage[] {
  const missing = writable.filter((code) => !languages.some((language) => language.code === code));
  return [
    ...languages,
    ...missing.map((code) => ({ ...defaultView(code), state: 'draft' as const, isDefault: false })),
  ]
    .map(({ code, nativeName, englishName, direction, state, isDefault }) => ({
      code,
      nativeName,
      englishName,
      direction,
      state,
      isDefault,
      writable: writable.includes(code),
    }))
    .sort(
      (a, b) =>
        Number(b.isDefault) - Number(a.isDefault) || registryOrder(a.code) - registryOrder(b.code),
    );
}

/** The newest changes of one language of the Market on one surface (at most 100). */
export const HISTORY_LIMIT = 100;

export async function viewLanguageHistory(
  deps: LanguagesDependencies,
  context: CallContext,
  input: { readonly language?: unknown; readonly surface?: unknown },
): Promise<Result<readonly MarketLanguageHistoryEntry[], LanguagesFailure>> {
  const entry = supportedLanguage(input?.language);
  if (entry === null) {
    return err({ code: 'validation.failed', fields: [{ path: 'language', code: 'value' }] });
  }
  const surface = input.surface === undefined ? 'site' : parseSurface(input.surface);
  if (surface === null) {
    return err({ code: 'validation.failed', fields: [{ path: 'surface', code: 'value' }] });
  }
  return deps.unitOfWork.run<readonly MarketLanguageHistoryEntry[], LanguagesFailure>(
    context.market,
    async () =>
      ok(await deps.languages.history(context.market, entry.code, surface, HISTORY_LIMIT)),
    { readOnly: true },
  );
}

/**
 * The languages of the Market for another module's port: the default first, then those whose
 * state is in `states`, in registry order. A store that cannot be read answers the default alone
 * (the safe value, ADR-0057 decision 6), logged with a code only. This strict read throws instead,
 * for the snapshot that keeps its last answer.
 */
export async function readMarketLanguagesStrict(
  deps: Pick<LanguagesDependencies, 'unitOfWork' | 'languages' | 'defaults'>,
  market: MarketContext,
  states: readonly LanguageState[],
): Promise<readonly string[]> {
  const defaultLanguage = deps.defaults.defaultLanguage(market);
  const read = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.languages.list(market)),
    { readOnly: true },
  );
  if (!read.ok) throw new Error('unit-failed');
  const chosen = read.value
    .filter((row) => row.language !== defaultLanguage && states.includes(row.state))
    .map((row) => row.language)
    .sort((a, b) => registryOrder(a) - registryOrder(b));
  return [defaultLanguage, ...chosen];
}

export async function readMarketLanguages(
  deps: LanguagesDependencies,
  context: CallContext,
  states: readonly LanguageState[],
): Promise<readonly string[]> {
  try {
    return await readMarketLanguagesStrict(deps, context.market, states);
  } catch {
    logger.warn({
      msg: 'languages.read-fell-back-to-default',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return [deps.defaults.defaultLanguage(context.market)];
  }
}

const languageIssue = (code: string): LanguagesFailure => ({
  code: 'validation.failed',
  fields: [{ path: 'language', code }],
});

/** An admin, or the system by the owner's `order`, adds a registry language to the Market as a Draft (version 1). */
export async function addLanguage(
  deps: LanguagesDependencies,
  context: CallContext,
  input: { readonly language?: unknown },
  order?: OwnerOrder,
): Promise<Result<LanguageChangeView, LanguagesFailure>> {
  const by = deciderOf(context, order);
  if (by === null) return err({ code: 'access.denied' });
  if (input?.language === deps.defaults.defaultLanguage(context.market)) {
    return err(languageIssue('default-language'));
  }
  const entry = supportedLanguage(input?.language);
  if (entry === null) return err(languageIssue('value'));
  const now = deps.clock.now();
  const record: MarketLanguageRecord = {
    id: deps.ids.next<'MarketLanguage'>(),
    language: entry.code,
    state: 'draft',
    version: 1,
    firstPublishedAt: null,
    addedAt: now,
    updatedAt: now,
  };
  const result = await deps.unitOfWork.run<LanguageChangeView, LanguagesFailure>(
    context.market,
    async () => {
      const added = await deps.languages.add(context.market, record, by, {
        id: deps.ids.next<'MarketLanguageChange'>(),
        surface: 'site',
        languageId: record.id,
        language: record.language,
        version: 1,
        fromState: null,
        toState: 'draft',
        reason: null,
        changedAt: now,
        changedBy: by,
      });
      if (!added) return err({ code: 'languages.conflict' });
      await deps.audit.record(
        context,
        MarketLanguageAdded.entry(record.id, {
          after: { language: entry.code as SupportedLanguageCode, version: 1 },
        }),
      );
      await deps.outbox.append(context, [
        LanguageAdded.record({
          aggregateId: record.id,
          aggregateVersion: 1,
          occurredAt: now,
          payload: { language: entry.code as SupportedLanguageCode },
        }),
      ]);
      return ok({ language: viewOf(record) });
    },
  );
  logOutcome(context, 'add', entry.code, result);
  return result;
}

interface TransitionInput {
  readonly language?: unknown;
  readonly expectedVersion?: unknown;
  readonly reason?: unknown;
  /** Publish only: the admin was told that no native reader reviewed the language, and goes on. */
  readonly withoutNativeReview?: unknown;
}

/** What the owner's order for the site of a language says beside its name. */
export interface PublishOrder extends OwnerOrder {
  /** The owner said that the languages go live before the legal pages are published and signed. */
  readonly beforeLegalPages?: boolean;
}

const EVENT_OF: Readonly<
  Record<
    LanguageTransition,
    typeof LanguagePublished | typeof LanguageTurnedOff | typeof LanguageRemoved
  >
> = {
  publish: LanguagePublished,
  'turn-off': LanguageTurnedOff,
  remove: LanguageRemoved,
};

export function stepUpFailure(refusal: StepUpRefusal):
  | { readonly code: 'access.denied' | 'access.unavailable' }
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
    } {
  if (
    refusal.code === 'second-factor.required' ||
    refusal.code === 'second-factor.enrolment-required'
  ) {
    return { code: refusal.code, actionKey: refusal.actionKey };
  }
  return { code: refusal.code === 'access.unavailable' ? 'access.unavailable' : 'access.denied' };
}

/**
 * Publish, turn off or remove one added language (ADR-0057 decision 7). Publish asks the gate
 * before the unit and spends the admin's fresh two-step code inside it, after the version check;
 * turn-off takes a mandatory reason and no code; remove takes a Draft never published, on the site or on
 * a panel (`market_languages` is the state of the site; panel-languages-flow.ts has the panels). By the
 * owner's `order` the system publishes, through the same gate; an order stands instead of the code.
 */
export async function changeLanguageState(
  deps: LanguagesDependencies,
  context: CallContext,
  transition: LanguageTransition,
  input: TransitionInput,
  order?: PublishOrder,
): Promise<Result<LanguageChangeView, LanguagesFailure>> {
  const by = deciderOf(context, order);
  if (by === null || (isOwnerOrder(by) && transition !== 'publish'))
    return err({ code: 'access.denied' });
  const fields: FieldIssue[] = [];
  const entry = supportedLanguage(input?.language);
  if (entry === null) fields.push({ path: 'language', code: 'value' });
  const { expectedVersion } = input ?? {};
  if (!Number.isSafeInteger(expectedVersion) || (expectedVersion as number) < 1) {
    fields.push({ path: 'expectedVersion', code: 'type' });
  }
  const goesOn = input?.withoutNativeReview;
  if (goesOn !== undefined && typeof goesOn !== 'boolean') {
    fields.push({ path: 'withoutNativeReview', code: 'type' });
  }
  const reason = transition === 'turn-off' ? parseReason(input?.reason) : null;
  if (transition === 'turn-off' && reason === null) fields.push({ path: 'reason', code: 'value' });
  if (fields.length > 0 || entry === null) return err({ code: 'validation.failed', fields });
  const language = entry.code;
  const seen = expectedVersion as number;

  let nativeReviewed: boolean | null = null;
  let legalPagesSigned: boolean | null = null;
  if (transition === 'publish') {
    // Before the unit (a facade or gate call never runs inside one); an error is not ready.
    let answer;
    try {
      answer = await deps.gate.check(context, language);
    } catch {
      answer = { ready: false, checksLeft: 1 };
    }
    // Only an order of the system: an admin has no such answer to give.
    const beforeLegalPages =
      isOwnerOrder(by) && order?.beforeLegalPages === true && answer.onlyLegalPagesLeft === true;
    if (!answer.ready && !beforeLegalPages) {
      const result = err({
        code: 'languages.gate-not-ready' as const,
        checksLeft: Math.max(1, answer.checksLeft),
      });
      logOutcome(context, transition, language, result);
      return result;
    }
    if (answer.nativeReviewer !== undefined && answer.nativeReviewer === by) {
      const result = err({ code: 'languages.native-reviewer-cannot-publish' as const });
      logOutcome(context, transition, language, result);
      return result;
    }
    legalPagesSigned = answer.ready;
    if ((answer.nativeReviewer ?? null) === null && goesOn !== true) {
      const result = err({ code: 'languages.native-review-missing' as const });
      logOutcome(context, transition, language, result);
      return result;
    }
  }

  const now = deps.clock.now();
  const result = await deps.unitOfWork.run<LanguageChangeView, LanguagesFailure>(
    context.market,
    async () => {
      const row = await deps.languages.find(context.market, language);
      if (row === null) return err({ code: 'languages.not-found' });
      if (row.version !== seen) return err({ code: 'languages.conflict' });
      const next = nextState(row.state, transition, row.firstPublishedAt !== null);
      if (!next.ok) return err(next.error);
      if (transition === 'publish') {
        // Held first: a native review signed since the gate answered is seen here, and none is signed
        // until this unit ends.
        if (!(await deps.languages.hold(context.market, row.id, seen))) {
          return err({ code: 'languages.conflict' });
        }
        const native = await deps.signOffs.nativeReview(context.market, row.id);
        if (native !== null && native.reviewer === by) {
          return err({ code: 'languages.native-reviewer-cannot-publish' });
        }
        nativeReviewed = native !== null;
        if (!nativeReviewed && goesOn !== true) {
          return err({ code: 'languages.native-review-missing' });
        }
        if (!isOwnerOrder(by)) {
          const spent = await deps.stepUp.consume(context, LANGUAGES_PUBLISH_STEP_UP);
          if (!spent.ok) return err(stepUpFailure(spent.error));
        }
      }
      const version = row.version + 1;
      const toState: LanguageHistoryState = next.value;
      const history: MarketLanguageHistoryEntry = {
        id: deps.ids.next<'MarketLanguageChange'>(),
        surface: 'site',
        languageId: row.id,
        language,
        version,
        fromState: row.state,
        toState,
        reason,
        changedAt: now,
        changedBy: by,
      };
      let after: MarketLanguageRecord | null;
      if (toState === 'removed') {
        // Held first: no panel can get or publish a row of the language from here on.
        if (!(await deps.languages.hold(context.market, row.id, seen))) {
          return err({ code: 'languages.conflict' });
        }
        const onPanels = (await deps.panels.list(context.market)).filter(
          (panel) => panel.language === language,
        );
        if (onPanels.some((panel) => panel.firstPublishedAt !== null)) {
          return err({ code: 'languages.state-invalid' });
        }
        await deps.panels.removeDrafts(context.market, language);
        const removed = await deps.languages.remove(context.market, row.id, seen, history);
        if (!removed) return err({ code: 'languages.conflict' });
        after = null;
      } else {
        const firstPublishedAt = row.firstPublishedAt ?? (toState === 'published' ? now : null);
        const changed = await deps.languages.change(
          context.market,
          {
            id: row.id,
            expectedVersion: seen,
            state: toState,
            firstPublishedAt,
            at: now,
            by,
          },
          history,
        );
        if (!changed) return err({ code: 'languages.conflict' });
        after = { ...row, state: toState, version, firstPublishedAt, updatedAt: now };
      }
      await deps.audit.record(
        context,
        MarketLanguageStateChanged.entry(row.id, {
          before: { state: row.state },
          after: {
            language: language as SupportedLanguageCode,
            state: toState,
            version,
            nativeReviewed,
            legalPagesSigned,
          },
        }),
      );
      await deps.outbox.append(context, [
        EVENT_OF[transition].record({
          aggregateId: row.id,
          aggregateVersion: version,
          occurredAt: now,
          payload: { language: language as SupportedLanguageCode },
        }),
      ]);
      return ok({ language: after === null ? null : viewOf(after) });
    },
  );
  logOutcome(context, transition, language, result);
  return result;
}

/** Ids and codes only: never a reason. */
export function logOutcome(
  context: CallContext,
  action: string,
  language: string,
  result: Result<unknown, LanguagesFailure>,
): void {
  logger.log({
    msg: `languages.${action}`,
    outcome: result.ok ? 'done' : result.error.code,
    language,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}
