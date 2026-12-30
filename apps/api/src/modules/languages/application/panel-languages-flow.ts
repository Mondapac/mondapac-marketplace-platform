import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import { LANGUAGES_PUBLISH_STEP_UP } from '../contracts/step-up';
import { PanelLanguagePagesSeen, PanelLanguageStateChanged } from '../domain/audit';
import { PanelLanguagePublished, PanelLanguageTurnedOff } from '../domain/events';
import { nextState, parseReason, type LanguageState } from '../domain/market-language';
import { isOwnerOrder, type OwnerOrder } from '../domain/owner-order';
import { evaluatePanelGate, type PanelGateAnswer } from '../domain/panel-gate';
import { isSensitivePanelKey } from '../domain/panel-sensitive';
import {
  PANEL_DEFAULT_LANGUAGE,
  PANEL_SURFACES,
  panelKind,
  parsePanelSurface,
  type LanguageSurface,
  type PanelSurface,
} from '../domain/surfaces';
import { supportedLanguage, type SupportedLanguageCode } from '../domain/supported-languages';
import {
  deciderOf,
  logOutcome,
  registryOrder,
  stepUpFailure,
  type FieldIssue,
  type LanguagesFailure,
} from './languages-flow';
import type { PanelLanguagesDependencies } from './panel-languages-dependencies';
import type { MarketLanguageRecord } from './ports/market-language.repository';
import type { PagesSeen, PanelLanguageRecord } from './ports/panel-language.repository';

// The languages of the seller panel and the admin panel (ADR-0068 decision 4). A language is added to
// the Market once (languages-flow.ts); each panel publishes it on its own, behind its own gate: every
// text of the panel Reviewed, the sensitive ones approved by a second person, and a person who looked
// at the pages. English is the default of both panels and has no row.

const logger = new Logger('PanelLanguagesFlow');

const everPublished = (row: PanelLanguageRecord | null): boolean => row?.firstPublishedAt != null;

// ---- the gate --------------------------------------------------------------------------------

/**
 * The gate of one panel for any language, inside the caller's read-only unit. The database counts;
 * only the names of the panel's keys are read, for the sensitive list of the running code.
 */
async function readPanelGate(
  deps: PanelLanguagesDependencies,
  market: MarketContext,
  surface: PanelSurface,
): Promise<(language: string, row: PanelLanguageRecord | null) => PanelGateAnswer> {
  const kind = panelKind(surface);
  const { activeKeys, byLanguage } = await deps.translations.coverage(market, [kind]);
  const names = await deps.translations.activeKeyNames(market, kind);
  const sensitive = names.filter(isSensitivePanelKey);
  const approved = await deps.translations.approvedCounts(market, sensitive);
  return (language, row) =>
    evaluatePanelGate({
      texts: { done: byLanguage.get(language)?.get('reviewed') ?? 0, total: activeKeys },
      sensitive: { done: approved.get(language) ?? 0, total: sensitive.length },
      pagesSeen: row?.pagesSeen != null,
    });
}

export interface PanelLanguageView {
  readonly language: string;
  readonly surface: PanelSurface;
  readonly state: LanguageState;
  /** 0 until somebody ticks "pages seen" for the first time. */
  readonly version: number;
  readonly everPublished: boolean;
  readonly updatedAt: Temporal.Instant | null;
  readonly pagesSeen: PagesSeen | null;
}

export interface PanelLanguageGateView extends PanelLanguageView, PanelGateAnswer {}

const viewOf = (
  language: string,
  surface: PanelSurface,
  row: PanelLanguageRecord | null,
): PanelLanguageView => ({
  language,
  surface,
  state: row?.state ?? 'draft',
  version: row?.version ?? 0,
  everPublished: everPublished(row),
  updatedAt: row?.updatedAt ?? null,
  pagesSeen: row?.pagesSeen ?? null,
});

interface TargetInput {
  readonly language?: unknown;
  readonly surface?: unknown;
}

function targetOf(
  input: TargetInput,
  fields: FieldIssue[],
): { readonly language: SupportedLanguageCode; readonly surface: PanelSurface } | null {
  const entry = supportedLanguage(input?.language);
  if (entry === null) fields.push({ path: 'language', code: 'value' });
  else if (entry.code === PANEL_DEFAULT_LANGUAGE) {
    fields.push({ path: 'language', code: 'default-language' });
  }
  const surface = parsePanelSurface(input?.surface);
  if (surface === null) fields.push({ path: 'surface', code: 'value' });
  if (fields.length > 0 || entry === null || surface === null) return null;
  return { language: entry.code as SupportedLanguageCode, surface };
}

/** The gate of an added language on one panel (the caller holds the view key). */
export async function viewPanelLanguageGate(
  deps: PanelLanguagesDependencies,
  context: CallContext,
  input: TargetInput,
): Promise<Result<PanelLanguageGateView, LanguagesFailure>> {
  const fields: FieldIssue[] = [];
  const target = targetOf(input, fields);
  if (target === null) return err({ code: 'validation.failed', fields });
  const { language, surface } = target;
  return deps.unitOfWork.run<PanelLanguageGateView, LanguagesFailure>(
    context.market,
    async () => {
      if ((await deps.languages.find(context.market, language)) === null) {
        return err({ code: 'languages.not-found' });
      }
      const row = await deps.panels.find(context.market, language, surface);
      const gate = await readPanelGate(deps, context.market, surface);
      return ok({ ...viewOf(language, surface, row), ...gate(language, row) });
    },
    { readOnly: true },
  );
}

// ---- the three surfaces side by side ---------------------------------------------------------

export interface SurfaceStateView {
  readonly surface: LanguageSurface;
  readonly state: LanguageState;
  readonly version: number;
  readonly everPublished: boolean;
  readonly updatedAt: Temporal.Instant | null;
  readonly ready: boolean;
  readonly checksLeft: number;
}

export interface LanguageSurfacesView {
  /** What each surface shows without a published language. */
  readonly defaults: { readonly site: string; readonly panels: string };
  readonly languages: readonly {
    readonly code: string;
    /** The site first, then the panels; English has no panel state of its own. */
    readonly surfaces: readonly SurfaceStateView[];
  }[];
}

/**
 * Every added language with its state and the checks left on the site and on each panel (Settings ›
 * Languages). The caller holds the view key.
 */
export async function viewLanguageSurfaces(
  deps: PanelLanguagesDependencies,
  context: CallContext,
): Promise<Result<LanguageSurfacesView, LanguagesFailure>> {
  const { market } = context;
  const site = deps.defaults.defaultLanguage(market);
  const read = await deps.unitOfWork.run<
    {
      readonly languages: readonly MarketLanguageRecord[];
      readonly panels: (language: string) => readonly SurfaceStateView[];
    },
    LanguagesFailure
  >(
    market,
    async () => {
      const languages = (await deps.languages.list(market))
        .filter((row) => row.language !== site)
        .slice()
        .sort((a, b) => registryOrder(a.language) - registryOrder(b.language));
      const rows = languages.length === 0 ? [] : await deps.panels.list(market);
      const gates: (readonly [PanelSurface, Awaited<ReturnType<typeof readPanelGate>>])[] = [];
      for (const surface of languages.length === 0 ? [] : PANEL_SURFACES) {
        gates.push([surface, await readPanelGate(deps, market, surface)]);
      }
      return ok({
        languages,
        panels: (language: string) =>
          language === PANEL_DEFAULT_LANGUAGE
            ? []
            : gates.map(([surface, gate]): SurfaceStateView => {
                const row =
                  rows.find((each) => each.language === language && each.surface === surface) ??
                  null;
                const { ready, checksLeft } = gate(language, row);
                const { state, version, everPublished, updatedAt } = viewOf(language, surface, row);
                return { surface, state, version, everPublished, updatedAt, ready, checksLeft };
              }),
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { languages, panels } = read.value;
  // The site's gate asks other modules: outside any unit.
  const siteGates = await deps.gate.checkMany(
    context,
    languages.map((row) => row.language),
  );
  return ok({
    defaults: { site, panels: PANEL_DEFAULT_LANGUAGE },
    languages: languages.map((row) => {
      const gate = siteGates.get(row.language) ?? { ready: false, checksLeft: 1 };
      return {
        code: row.language,
        surfaces: [
          {
            surface: 'site',
            state: row.state,
            version: row.version,
            everPublished: row.firstPublishedAt !== null,
            updatedAt: row.updatedAt,
            ready: gate.ready,
            checksLeft: gate.checksLeft,
          },
          ...panels(row.language),
        ],
      };
    }),
  });
}

// ---- changes ---------------------------------------------------------------------------------

/** The language's row, held until the unit ends; a refusal when it is gone or just changed. */
async function holdLanguage(
  deps: PanelLanguagesDependencies,
  market: MarketContext,
  language: string,
): Promise<LanguagesFailure | null> {
  const row = await deps.languages.find(market, language);
  if (row === null) return { code: 'languages.not-found' };
  return (await deps.languages.hold(market, row.id, row.version))
    ? null
    : { code: 'languages.conflict' };
}

const isVersion = (value: unknown, least: number): value is number =>
  Number.isSafeInteger(value) && (value as number) >= least;

/**
 * An admin ticks, or takes back, that they looked at the panel's pages in the language: the check that
 * no count can make. It is asked again after every turn-off, and cannot be taken back while the
 * language is published. For a language that comes with the release, the system records the release's own
 * `check` of the pages in place of a person, by the owner's order.
 */
export async function markPanelPagesSeen(
  deps: PanelLanguagesDependencies,
  context: CallContext,
  input: TargetInput & { readonly seen?: unknown; readonly expectedVersion?: unknown },
  ordered?: OwnerOrder & { readonly check: PagesSeen },
): Promise<Result<PanelLanguageView, LanguagesFailure>> {
  const by = deciderOf(context, ordered && { ownerOrder: ordered.ownerOrder });
  if (by === null || (isOwnerOrder(by) && input.seen !== true))
    return err({ code: 'access.denied' });
  const fields: FieldIssue[] = [];
  const target = targetOf(input, fields);
  const { seen, expectedVersion } = input ?? {};
  if (typeof seen !== 'boolean') fields.push({ path: 'seen', code: 'type' });
  if (!isVersion(expectedVersion, 0)) fields.push({ path: 'expectedVersion', code: 'type' });
  if (target === null || typeof seen !== 'boolean' || !isVersion(expectedVersion, 0)) {
    return err({ code: 'validation.failed', fields });
  }
  const { language, surface } = target;
  const now = deps.clock.now();
  const result = await deps.unitOfWork.run<PanelLanguageView, LanguagesFailure>(
    context.market,
    async () => {
      const refused = await holdLanguage(deps, context.market, language);
      if (refused !== null) return err(refused);
      const row = await deps.panels.find(context.market, language, surface);
      if ((row?.version ?? 0) !== expectedVersion) return err({ code: 'languages.conflict' });
      if (row?.state === 'published') return err({ code: 'languages.state-invalid' });
      const pagesSeen = !seen ? null : isOwnerOrder(by) ? ordered!.check : { at: now, by };
      let next: PanelLanguageRecord;
      if (row === null) {
        next = {
          id: deps.ids.next<'PanelLanguage'>(),
          language,
          surface,
          state: 'draft',
          version: 1,
          firstPublishedAt: null,
          pagesSeen,
          addedAt: now,
          updatedAt: now,
        };
        if (!(await deps.panels.add(context.market, next, by))) {
          return err({ code: 'languages.conflict' });
        }
      } else {
        next = { ...row, version: row.version + 1, pagesSeen, updatedAt: now };
        const changed = await deps.panels.change(
          context.market,
          {
            id: row.id,
            expectedVersion,
            state: row.state,
            firstPublishedAt: row.firstPublishedAt,
            pagesSeen,
            at: now,
            by,
          },
          null,
        );
        if (!changed) return err({ code: 'languages.conflict' });
      }
      await deps.audit.record(
        context,
        PanelLanguagePagesSeen.entry(next.id, {
          after: {
            language,
            surface,
            seen,
            version: next.version,
            releaseCheck: typeof pagesSeen?.by === 'object' ? true : null,
          },
        }),
      );
      return ok(viewOf(language, surface, next));
    },
  );
  logOutcome(context, `${surface}-pages-seen`, language, result);
  return result;
}

/**
 * Publishes a language on a panel, or turns it off there. Publish asks the panel's gate before the
 * unit and spends the admin's fresh two-step code inside it, after the version check; a turn-off
 * takes a reason and no code, and clears the "pages seen" tick. History, audit and one event. By the owner's
 * `order` the system publishes, through the same gate; an order stands instead of the code.
 */
export async function changePanelLanguageState(
  deps: PanelLanguagesDependencies,
  context: CallContext,
  transition: 'publish' | 'turn-off',
  input: TargetInput & { readonly expectedVersion?: unknown; readonly reason?: unknown },
  order?: OwnerOrder,
): Promise<Result<PanelLanguageView, LanguagesFailure>> {
  const by = deciderOf(context, order);
  if (by === null || (isOwnerOrder(by) && transition !== 'publish'))
    return err({ code: 'access.denied' });
  const fields: FieldIssue[] = [];
  const target = targetOf(input, fields);
  const { expectedVersion } = input ?? {};
  // 0 is what the page shows for a language nobody has worked on: its gate then answers.
  if (!isVersion(expectedVersion, 0)) fields.push({ path: 'expectedVersion', code: 'type' });
  const reason = transition === 'turn-off' ? parseReason(input?.reason) : null;
  if (transition === 'turn-off' && reason === null) fields.push({ path: 'reason', code: 'value' });
  if (fields.length > 0 || target === null || !isVersion(expectedVersion, 0)) {
    return err({ code: 'validation.failed', fields });
  }
  const { language, surface } = target;
  const action = `${surface}-${transition}`;

  if (transition === 'publish') {
    const gate = await viewPanelLanguageGate(deps, context, { language, surface });
    if (!gate.ok) return gate;
    if (!gate.value.ready) {
      const result = err({
        code: 'languages.gate-not-ready' as const,
        checksLeft: gate.value.checksLeft,
      });
      logOutcome(context, action, language, result);
      return result;
    }
  }

  const now = deps.clock.now();
  const result = await deps.unitOfWork.run<PanelLanguageView, LanguagesFailure>(
    context.market,
    async () => {
      const refused = await holdLanguage(deps, context.market, language);
      if (refused !== null) return err(refused);
      const row = await deps.panels.find(context.market, language, surface);
      if ((row?.version ?? 0) !== expectedVersion) return err({ code: 'languages.conflict' });
      // No row: a Draft nobody has looked at, so there is nothing to turn off, and no green gate.
      if (row === null) return err({ code: 'languages.state-invalid' });
      const next = nextState(row.state, transition, everPublished(row));
      if (!next.ok) return err(next.error);
      const state = next.value as LanguageState;
      if (transition === 'publish') {
        // The tick may have been taken back since the gate was read.
        if (row.pagesSeen === null) return err({ code: 'languages.gate-not-ready', checksLeft: 1 });
        if (!isOwnerOrder(by)) {
          const spent = await deps.stepUp.consume(context, LANGUAGES_PUBLISH_STEP_UP);
          if (!spent.ok) return err(stepUpFailure(spent.error));
        }
      }
      const version = row.version + 1;
      const firstPublishedAt = row.firstPublishedAt ?? now;
      const pagesSeen = transition === 'publish' ? row.pagesSeen : null;
      const changed = await deps.panels.change(
        context.market,
        {
          id: row.id,
          expectedVersion,
          state,
          firstPublishedAt,
          pagesSeen,
          at: now,
          by,
        },
        {
          id: deps.ids.next<'MarketLanguageChange'>(),
          surface,
          languageId: row.id,
          language,
          version,
          fromState: row.state,
          toState: state,
          reason,
          changedAt: now,
          changedBy: by,
        },
      );
      if (!changed) return err({ code: 'languages.conflict' });
      await deps.audit.record(
        context,
        PanelLanguageStateChanged.entry(row.id, {
          before: { state: row.state },
          after: { language, surface, state, version },
        }),
      );
      const event = transition === 'publish' ? PanelLanguagePublished : PanelLanguageTurnedOff;
      await deps.outbox.append(context, [
        event.record({
          aggregateId: row.id,
          aggregateVersion: version,
          occurredAt: now,
          payload: { language, surface },
        }),
      ]);
      return ok(
        viewOf(language, surface, {
          ...row,
          state,
          version,
          firstPublishedAt,
          pagesSeen,
          updatedAt: now,
        }),
      );
    },
  );
  logOutcome(context, action, language, result);
  return result;
}

// ---- what a panel shows ----------------------------------------------------------------------

/**
 * The languages a panel's users may choose: English, then the ones published on that panel. A store
 * that cannot be read answers English alone, logged with a code only: the panel stays usable.
 */
export async function readPanelLanguages(
  deps: Pick<PanelLanguagesDependencies, 'unitOfWork' | 'panels'>,
  context: CallContext,
  surface: PanelSurface,
): Promise<readonly string[]> {
  try {
    const read = await deps.unitOfWork.run<readonly PanelLanguageRecord[], never>(
      context.market,
      async () => ok(await deps.panels.list(context.market)),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('unit-failed');
    const published = read.value
      .filter(
        (row) =>
          row.surface === surface &&
          row.state === 'published' &&
          row.language !== PANEL_DEFAULT_LANGUAGE,
      )
      .map((row) => row.language)
      .sort((a, b) => registryOrder(a) - registryOrder(b));
    return [PANEL_DEFAULT_LANGUAGE, ...published];
  } catch {
    logger.warn({
      msg: 'languages.panel-read-fell-back-to-english',
      surface,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return [PANEL_DEFAULT_LANGUAGE];
  }
}
