import { Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import {
  StorefrontFooterDraftSaved,
  StorefrontFooterPublished,
  StorefrontFooterRestored,
} from '../../domain/audit';
import { StorefrontFooterPublishedEvent } from '../../domain/events';
import { isRecord, problem, type Problems } from '../../domain/fields';
import {
  DEFAULT_FOOTER,
  FOOTER_ICONS,
  FOOTER_INFO_PAGES,
  FOOTER_LIMITS,
  FOOTER_SITE_PAGES,
  FOOTER_TEXT_PREFIX,
  PAYMENT_MARKS,
  changedFooterSections,
  footerLinkStatus,
  footerTextsByPath,
  footerTextsOf,
  parseFooter,
  publicFooterOf,
  type FooterDocument,
  type FooterLinkFacts,
  type FooterLinkStatus,
  type FooterSection,
  type PublicFooter,
} from '../../domain/footer';
import { blockedPaths } from '../blocked-fields';
import { adminOf } from '../page-flow';
import { categoryPaths } from '../public-slide-flow';
import type { FooterVersionRecord } from '../ports/footer.store';
import type { FooterDependencies } from '../storefront-dependencies';

// The footer of the buyer site, managed in CMS › Footer (footer management design v3, phase 1).
// It works like Menus: an editor saves the whole document as a draft, buyers see only what a
// platform admin publishes, and every publish is a version that can be copied back into the
// draft. The history is insert-only (`storefront.footer_versions`): every save, publish and
// restore appends a version, so two admins cannot overwrite each other (a stale
// `expectedVersion` is a conflict) and nothing is ever lost. Until the first publish buyers see
// the built-in footer (`DEFAULT_FOOTER`). A publish hands the visible texts to translation
// (`page.footer.*`) through storefront's own event subscriber.

const logger = new Logger('StorefrontFooter');

/** The published versions the history shows (design: under 50 rows, so no super list). */
export const FOOTER_VERSIONS_SHOWN = 30;

export type FooterFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'validation.failed'; readonly fields: Problems }
  /** Another admin saved, published or restored since this screen was loaded. */
  | { readonly code: 'storefront.conflict' }
  /** Publish with no unpublished change. */
  | { readonly code: 'storefront.nothing-to-publish' }
  | { readonly code: 'storefront.version-not-found' };

export interface FooterVersionView {
  readonly version: number;
  readonly publishedAt: Temporal.Instant;
  readonly publishedBy: Id<'Account'>;
  /** The version a restore copied this one from, when it came from a restore. */
  readonly restoredFrom: number | null;
  /** What changed against the version published before it (all sections for the first). */
  readonly changed: readonly FooterSection[];
}

export interface FooterAdminView {
  /** The newest version (0 before the first save); send it back as `expectedVersion`. */
  readonly version: number;
  /** The draft holds changes buyers do not see yet. */
  readonly hasDraftChanges: boolean;
  /** The working copy: the newest version, or the built-in footer before the first save. */
  readonly draft: {
    readonly document: FooterDocument;
    readonly changedAt: Temporal.Instant | null;
    readonly changedBy: Id<'Account'> | null;
  };
  /** What buyers see; null while they see the built-in footer. */
  readonly published: {
    readonly version: number;
    readonly document: FooterDocument;
    readonly publishedAt: Temporal.Instant;
  } | null;
  /** Each draft link's status, by link id (`page-not-live`: hidden on the site). */
  readonly linkStatus: Readonly<Record<string, FooterLinkStatus>>;
  /** Draft texts that hold a blocked word: a warning only, by path; never the text or the word. */
  readonly blockedFields: readonly string[];
  /** Published versions, newest first, at most {@link FOOTER_VERSIONS_SHOWN}. */
  readonly versions: readonly FooterVersionView[];
  /** The built-in footer ("Reset to default" saves it as the draft). */
  readonly defaults: FooterDocument;
  readonly choices: {
    readonly icons: readonly string[];
    readonly paymentMarks: readonly string[];
    readonly sitePages: readonly {
      readonly key: string;
      readonly path: string;
      readonly live: boolean;
    }[];
    readonly infoPages: readonly {
      readonly key: string;
      readonly path: string;
      readonly live: boolean;
    }[];
    readonly limits: typeof FOOTER_LIMITS;
  };
}

export interface PublicFooterView extends PublicFooter {
  /** The published version (0: the built-in footer). */
  readonly version: number;
  /** The language the texts were translated into; null: the English. */
  readonly language: string | null;
}

/** Fixed namespace of the footer aggregate's id; never change it (consumers key on the id). */
const AGGREGATE_NAMESPACE = 'storefront.footer.v1';

/** The one aggregate id of a Market's footer: the same for every version. */
export function footerAggregateId(market: MarketContext): Id<'StorefrontFooter'> {
  const bytes = createHash('sha256')
    .update(`${AGGREGATE_NAMESPACE}:${market.marketId}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` as Id<'StorefrontFooter'>;
}

const failed = (error: unknown, msg: string, context: CallContext) => {
  logger.error({
    msg,
    error: error instanceof Error ? error.name : 'unknown',
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return err({ code: 'access.unavailable' } as const);
};

/** The information pages with a published version, in the unit of the caller. */
async function publishedInfoPages(
  deps: FooterDependencies,
  market: MarketContext,
): Promise<Set<string>> {
  const keys = new Set(FOOTER_INFO_PAGES.map((page) => page.key));
  const rows = (await deps.pages.listPages(market, 500)).filter(
    (row) => row.kind === 'system' && row.systemKey !== null && keys.has(row.systemKey),
  );
  if (rows.length === 0) return new Set();
  const published = new Set(
    (await deps.pages.summaries(market))
      .filter((entry) => entry.publishedVersionNo !== null)
      .map((entry) => entry.pageId as string),
  );
  return new Set(rows.filter((row) => published.has(row.id)).map((row) => row.systemKey!));
}

/** The live category paths, asked of catalog outside the unit; null on a fault (never guessed). */
async function liveCategories(
  deps: FooterDependencies,
  context: CallContext,
  document: FooterDocument,
): Promise<ReadonlyMap<string, string> | null> {
  const asks = document.columns.some((column) =>
    column.links.some((entry) => entry.target.kind === 'category'),
  );
  if (!asks) return new Map();
  try {
    const rows = await deps.links.categories(context);
    return rows === null ? null : categoryPaths(rows);
  } catch {
    return null;
  }
}

function linkStatuses(
  document: FooterDocument,
  facts: FooterLinkFacts,
): Record<string, FooterLinkStatus> {
  const out: Record<string, FooterLinkStatus> = {};
  for (const column of document.columns) {
    for (const entry of column.links) out[entry.id] = footerLinkStatus(entry.target, facts);
  }
  return out;
}

function versionViews(records: readonly FooterVersionRecord[]): FooterVersionView[] {
  // `records` is newest first; one more than shown is read, so the oldest shown has a "before".
  return records.slice(0, FOOTER_VERSIONS_SHOWN).map((record, index) => {
    const previous = records[index + 1]?.document ?? null;
    const changed =
      record.document === null
        ? []
        : previous === null
          ? changedFooterSections(DEFAULT_FOOTER, record.document)
          : changedFooterSections(previous, record.document);
    return {
      version: record.version,
      publishedAt: record.changedAt,
      publishedBy: record.changedBy,
      restoredFrom: record.restoredFrom,
      changed,
    };
  });
}

interface Snapshot {
  readonly latest: FooterVersionRecord | null;
  readonly published: readonly FooterVersionRecord[];
  readonly infoPages: Set<string>;
}

async function snapshot(deps: FooterDependencies, market: MarketContext): Promise<Snapshot> {
  const [latest, published, infoPages] = [
    await deps.footers.latest(market),
    await deps.footers.published(market, FOOTER_VERSIONS_SHOWN + 1),
    await publishedInfoPages(deps, market),
  ];
  return { latest, published, infoPages };
}

/** The working copy of a snapshot: the newest readable document, else the built-in one. */
const workingCopy = (state: Snapshot): FooterDocument => state.latest?.document ?? DEFAULT_FOOTER;

async function adminView(
  deps: FooterDependencies,
  context: CallContext,
  state: Snapshot,
): Promise<FooterAdminView> {
  const document = workingCopy(state);
  const facts: FooterLinkFacts = {
    publishedInfoPages: state.infoPages,
    categoryPaths: await liveCategories(deps, context, document),
  };
  const live = state.published.find((record) => record.document !== null) ?? null;
  return {
    version: state.latest?.version ?? 0,
    hasDraftChanges: state.latest?.kind === 'draft',
    draft: {
      document,
      changedAt: state.latest?.changedAt ?? null,
      changedBy: state.latest?.changedBy ?? null,
    },
    published:
      live === null
        ? null
        : { version: live.version, document: live.document!, publishedAt: live.changedAt },
    linkStatus: linkStatuses(document, facts),
    blockedFields: blockedPaths(
      footerTextsByPath(document),
      deps.blockedWords.termsFor(context.market),
    ),
    versions: versionViews(state.published),
    defaults: DEFAULT_FOOTER,
    choices: {
      icons: FOOTER_ICONS,
      paymentMarks: PAYMENT_MARKS,
      sitePages: FOOTER_SITE_PAGES,
      infoPages: FOOTER_INFO_PAGES.map((page) => ({
        ...page,
        live: state.infoPages.has(page.key),
      })),
      limits: FOOTER_LIMITS,
    },
  };
}

/** The footer for the admin page: draft, what buyers see, link status and the history. */
export async function viewFooter(
  deps: FooterDependencies,
  context: CallContext,
): Promise<Result<FooterAdminView, FooterFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  try {
    const read = await deps.unitOfWork.run<Snapshot, never>(
      context.market,
      async () => ok(await snapshot(deps, context.market)),
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    return ok(await adminView(deps, context, read.value));
  } catch (error) {
    return failed(error, 'storefront.footer-view.failed', context);
  }
}

function expectedVersionOf(fields: Problems, raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0) return raw;
  problem(fields, 'expectedVersion', raw === undefined ? 'required' : 'type');
  return null;
}

function closedInput(
  input: unknown,
  allowed: readonly string[],
): Problems | Record<string, unknown> {
  if (!isRecord(input)) return [{ path: '', code: 'type' }];
  const fields: Problems = [];
  for (const key of Object.keys(input).sort()) {
    if (!allowed.includes(key)) problem(fields, key.slice(0, 64), 'unknown-field');
  }
  return fields.length > 0 ? fields : input;
}

type Change = (
  state: Snapshot,
  admin: { readonly accountId: Id<'Account'> },
) => Promise<Result<'unchanged' | number, FooterFailure>>;

/** Runs one change in a unit, then answers the admin view as it is after it. */
async function change(
  deps: FooterDependencies,
  context: CallContext,
  expected: number,
  msg: string,
  body: Change,
): Promise<Result<FooterAdminView, FooterFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  try {
    const result = await deps.unitOfWork.run<Snapshot, FooterFailure>(context.market, async () => {
      const state = await snapshot(deps, context.market);
      if ((state.latest?.version ?? 0) !== expected) return err({ code: 'storefront.conflict' });
      const outcome = await body(state, admin);
      if (!outcome.ok) return outcome;
      return ok(outcome.value === 'unchanged' ? state : await snapshot(deps, context.market));
    });
    if (!result.ok) return result;
    return ok(await adminView(deps, context, result.value));
  } catch (error) {
    return failed(error, msg, context);
  }
}

/**
 * An editor saves the whole footer as the draft (`{ expectedVersion, document }`). Buyers see
 * nothing until it is published. The same document again changes nothing. Audited.
 */
export async function saveFooterDraft(
  deps: FooterDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<FooterAdminView, FooterFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const closed = closedInput(input, ['expectedVersion', 'document']);
  if (Array.isArray(closed)) return err({ code: 'validation.failed', fields: closed });
  const fields: Problems = [];
  const expected = expectedVersionOf(fields, closed['expectedVersion']);
  const next = parseFooter(fields, 'document', closed['document']);
  if (fields.length > 0 || next === null || expected === null) {
    return err({ code: 'validation.failed', fields });
  }
  const now = deps.clock.now();
  return change(deps, context, expected, 'storefront.footer-save.failed', async (state, admin) => {
    const before = workingCopy(state);
    const sections = changedFooterSections(before, next);
    if (sections.length === 0 && state.latest !== null) return ok('unchanged');
    const version = (state.latest?.version ?? 0) + 1;
    const written = await deps.footers.append(context.market, {
      version,
      kind: 'draft',
      document: next,
      restoredFrom: null,
      changedAt: now,
      changedBy: admin.accountId,
    });
    if (!written) return err({ code: 'storefront.conflict' });
    await deps.audit.record(
      context,
      StorefrontFooterDraftSaved.entry('footer', {
        before: { version: state.latest?.version ?? 0 },
        after: { version, changed: sections },
      }),
    );
    return ok(version);
  });
}

/**
 * A platform admin publishes the draft (`{ expectedVersion }`: the version they reviewed). Buyers
 * see it from now on; its texts go to translation. Audited.
 */
export async function publishFooter(
  deps: FooterDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<FooterAdminView, FooterFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const closed = closedInput(input, ['expectedVersion']);
  if (Array.isArray(closed)) return err({ code: 'validation.failed', fields: closed });
  const fields: Problems = [];
  const expected = expectedVersionOf(fields, closed['expectedVersion']);
  if (fields.length > 0 || expected === null) return err({ code: 'validation.failed', fields });
  const now = deps.clock.now();
  return change(
    deps,
    context,
    expected,
    'storefront.footer-publish.failed',
    async (state, admin) => {
      const latest = state.latest;
      if (latest === null || latest.kind !== 'draft' || latest.document === null) {
        return err({ code: 'storefront.nothing-to-publish' });
      }
      const live = state.published.find((record) => record.document !== null) ?? null;
      const version = latest.version + 1;
      const written = await deps.footers.append(context.market, {
        version,
        kind: 'published',
        document: latest.document,
        restoredFrom: latest.restoredFrom,
        changedAt: now,
        changedBy: admin.accountId,
      });
      if (!written) return err({ code: 'storefront.conflict' });
      await deps.audit.record(
        context,
        StorefrontFooterPublished.entry('footer', {
          before: { version: live?.version ?? 0 },
          after: {
            version,
            changed: changedFooterSections(live?.document ?? DEFAULT_FOOTER, latest.document),
          },
        }),
      );
      await deps.outbox.append(context, [
        StorefrontFooterPublishedEvent.record({
          aggregateId: footerAggregateId(context.market),
          aggregateVersion: version,
          occurredAt: now,
          payload: { version },
        }),
      ]);
      return ok(version);
    },
  );
}

/**
 * A platform admin copies an earlier published version into the draft (`{ expectedVersion,
 * version }`); it is published like any draft. Audited.
 */
export async function restoreFooterVersion(
  deps: FooterDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<FooterAdminView, FooterFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const closed = closedInput(input, ['expectedVersion', 'version']);
  if (Array.isArray(closed)) return err({ code: 'validation.failed', fields: closed });
  const fields: Problems = [];
  const expected = expectedVersionOf(fields, closed['expectedVersion']);
  const from = closed['version'];
  if (typeof from !== 'number' || !Number.isSafeInteger(from) || from < 1) {
    problem(fields, 'version', from === undefined ? 'required' : 'type');
  }
  if (fields.length > 0 || expected === null) return err({ code: 'validation.failed', fields });
  const source = from as number;
  const now = deps.clock.now();
  return change(
    deps,
    context,
    expected,
    'storefront.footer-restore.failed',
    async (state, admin) => {
      const record = await deps.footers.find(context.market, source);
      if (record === null || record.kind !== 'published' || record.document === null) {
        return err({ code: 'storefront.version-not-found' });
      }
      const version = (state.latest?.version ?? 0) + 1;
      const written = await deps.footers.append(context.market, {
        version,
        kind: 'draft',
        document: record.document,
        restoredFrom: source,
        changedAt: now,
        changedBy: admin.accountId,
      });
      if (!written) return err({ code: 'storefront.conflict' });
      await deps.audit.record(
        context,
        StorefrontFooterRestored.entry('footer', {
          before: { version: state.latest?.version ?? 0 },
          after: { version, from: source },
        }),
      );
      return ok(version);
    },
  );
}

/** A language code as the buyer site sends it. */
const LANGUAGE = /^[a-z]{2,3}$/u;

/**
 * The footer the buyer site draws, with no session: the newest published version (the built-in
 * footer before the first), hidden and not-live links left out, texts in `language` where a
 * Reviewed translation exists. A fault answers `access.unavailable`; the buyer app then draws its
 * own built-in footer, so the footer is never empty.
 */
export async function viewPublicFooter(
  deps: FooterDependencies,
  context: CallContext,
  input: { readonly language?: unknown },
): Promise<Result<PublicFooterView, FooterFailure>> {
  try {
    const read = await deps.unitOfWork.run<
      { version: number; document: FooterDocument; infoPages: Set<string> },
      never
    >(
      context.market,
      async () => {
        const live =
          (await deps.footers.published(context.market, 1)).find(
            (record) => record.document !== null,
          ) ?? null;
        return ok({
          version: live?.version ?? 0,
          document: live?.document ?? DEFAULT_FOOTER,
          infoPages: await publishedInfoPages(deps, context.market),
        });
      },
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    const { version, document, infoPages } = read.value;
    const facts: FooterLinkFacts = {
      publishedInfoPages: infoPages,
      categoryPaths: await liveCategories(deps, context, document),
    };
    const language = input?.language;
    let translated: Readonly<Record<string, string>> | null = null;
    if (typeof language === 'string' && LANGUAGE.test(language) && version > 0) {
      translated = await deps.pageTranslations.texts(context, language, FOOTER_TEXT_PREFIX);
    }
    const used = translated !== null && Object.keys(translated).length > 0;
    return ok({
      version,
      language: used ? (language as string) : null,
      ...publicFooterOf(document, facts, used ? translated : null),
    });
  } catch (error) {
    return failed(error, 'storefront.footer-public.failed', context);
  }
}

export type FooterTextsOutcome =
  | { readonly code: 'storefront.footer-texts-synced'; readonly texts: number }
  /** Nothing published yet (or the row cannot be read): nothing to translate. */
  | { readonly code: 'storefront.footer-texts-skipped' };

export type FooterTextsFailure =
  | { readonly code: 'access.denied' }
  /** Languages refused the texts (a fault): the delivery is retried. */
  | { readonly code: 'storefront.footer-translation-refused' };

/**
 * The handler `storefront.sync-footer-texts`: reads the current published footer (not the one
 * the event names, so a late or repeated delivery converges on what buyers read) and makes its
 * visible texts the footer's translatable texts (`page.footer.*`). Rule `system`.
 */
export async function syncFooterTexts(
  deps: FooterDependencies,
  context: CallContext,
): Promise<Result<FooterTextsOutcome, FooterTextsFailure>> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  const read = await deps.unitOfWork.run<FooterDocument | null, never>(
    context.market,
    async () => {
      const live = (await deps.footers.published(context.market, 1))[0] ?? null;
      return ok(live?.document ?? null);
    },
    { readOnly: true },
  );
  if (!read.ok || read.value === null) return ok({ code: 'storefront.footer-texts-skipped' });
  const texts = footerTextsOf(read.value);
  const answer = await deps.pageTranslations.sync(context, FOOTER_TEXT_PREFIX, texts);
  if (!answer.ok) {
    logger.warn({
      msg: 'storefront.footer-translation-refused',
      outcome: answer.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'storefront.footer-translation-refused' });
  }
  return ok({ code: 'storefront.footer-texts-synced', texts: texts.length });
}
