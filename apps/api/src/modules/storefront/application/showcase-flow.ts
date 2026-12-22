import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  StorefrontShowcaseArchived,
  StorefrontShowcaseCreated,
  StorefrontShowcaseDraftChanged,
  StorefrontShowcasePaused,
  StorefrontShowcasePublished,
  StorefrontShowcaseResumed,
  StorefrontShowcaseWindowChanged,
} from '../domain/audit';
import { StorefrontShowcaseTextsChangedEvent } from '../domain/events';
import { at, type Problems } from '../domain/fields';
import {
  checkedTexts,
  defaultConfig,
  draftChecks,
  isRelatedSource,
  MAX_VERSIONS_PER_SHOWCASE,
  NO_ITEMS,
  parseDraft,
  parseNewShowcase,
  parseWindow,
  readConfig,
  RELATED_TEMPLATE_KEY,
  showcaseStatusOf,
  storedConfig,
  type ShowcaseCheck,
  type ShowcaseConfig,
  type ShowcaseContent,
  type ShowcaseItems,
  type ShowcaseStatus,
  type ShowcaseWindow,
  usesRelatedSource,
} from '../domain/showcases';
import {
  recurrenceWindowProblems,
  UNREADABLE_RECURRENCE,
  type ShowcaseRecurrence,
} from '../domain/showcase-recurrence';
import { SYSTEM_PAGES } from '../domain/templates';
import { blockedPaths } from './blocked-fields';
import { adminOf, pathOf } from './page-flow';
import {
  SHOWCASE_USES_READ_LIMIT,
  type ShowcaseRecord,
  type ShowcaseStamp,
  type ShowcaseUse,
  type ShowcaseVersionRecord,
} from './ports/showcase.repository';
import type { StorefrontDependencies } from './storefront-dependencies';

// The admin side of showcases (design v5, sections 3, 5 and 8): an editor creates a showcase and
// changes its one draft in place; a platform admin publishes the draft they reviewed (it is then
// final), resumes a paused showcase, changes a published showcase's window and archives; an
// editor with the pause key pauses at once. Every method works in one unit of work in the
// request's Market, so a showcase of another Market is never found; every change locks the
// showcase row first and is audited. Buyers' reads (search, phase 1 PR 3) see only the live
// version of a live showcase inside its window; the state counter in their cache key rises with
// every change of what buyers see, so a pause acts at once.

export type ShowcaseFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: Problems }
  | { readonly code: 'storefront.showcase-not-found' }
  | { readonly code: 'storefront.showcase-archived' }
  | { readonly code: 'storefront.showcase-version-limit' }
  /** Publish with no draft: there is nothing new to publish. */
  | { readonly code: 'storefront.showcase-no-draft' }
  /** Publish of a draft that changed after the one the admin reviewed. */
  | { readonly code: 'storefront.showcase-draft-changed' }
  /** Publish of a draft with a blocking check (a title claim, unreadable colours, too few items). */
  | {
      readonly code: 'storefront.showcase-checks-failed';
      readonly checks: readonly ShowcaseCheck[];
    }
  /** Publish or resume of a showcase whose window has ended. */
  | { readonly code: 'storefront.showcase-ended' }
  | { readonly code: 'storefront.showcase-not-live' }
  | { readonly code: 'storefront.showcase-not-paused' }
  /** The window of a published showcase changes only through its own route (publish key). */
  | { readonly code: 'storefront.showcase-window-published' }
  /** Archive of a showcase that a published page still shows. */
  | { readonly code: 'storefront.showcase-in-use' };

export const MAX_SHOWCASES_LISTED = 1000;
export const MAX_SHOWCASE_VERSIONS_SHOWN = 50;

export interface ShowcaseVersionView {
  readonly id: Id<'StorefrontShowcaseVersion'>;
  readonly versionNo: number;
  /** Null when the stored settings no longer pass the schema (never served). */
  readonly config: ShowcaseConfig | null;
  readonly items: ShowcaseItems;
  readonly updatedAt: Temporal.Instant;
  readonly publishedAt: Temporal.Instant | null;
}

export interface ShowcaseSummaryView {
  readonly id: Id<'StorefrontShowcase'>;
  readonly content: ShowcaseContent;
  readonly internalName: string;
  readonly status: ShowcaseStatus;
  readonly startsAt: Temporal.Instant | null;
  readonly endsAt: Temporal.Instant | null;
  /** The weekly recurrence in the Market's zone (phase 5); null: shown all through the window. */
  readonly recurrence: ShowcaseRecurrence | null;
  readonly hasDraft: boolean;
  readonly updatedAt: Temporal.Instant;
}

export interface ShowcaseUseView {
  readonly pageId: Id<'StorefrontPage'>;
  /** The page's path in the buyer site (`/`, `/offers`, `/l/<slug>`). */
  readonly path: string;
  readonly title: string;
  readonly slot: string;
  /** 1-based, as the admin reads it. */
  readonly position: number;
  /** `published`: buyers see it there; `draft`: only once the page is published. */
  readonly state: 'draft' | 'published';
  readonly enabled: boolean;
}

export interface ShowcaseDetailView extends ShowcaseSummaryView {
  readonly draft: ShowcaseVersionView | null;
  readonly live: ShowcaseVersionView | null;
  /** The checks of the draft: `block` stops a publish, `warn` does not. */
  readonly checks: readonly ShowcaseCheck[];
  /** The draft's fields that hold a site blocked word (a warning; paths only, never a word). */
  readonly blockedFields: readonly string[];
  readonly usedOn: readonly ShowcaseUseView[];
  /** Newest first, at most {@link MAX_SHOWCASE_VERSIONS_SHOWN}. */
  readonly versions: readonly {
    readonly id: Id<'StorefrontShowcaseVersion'>;
    readonly versionNo: number;
    readonly updatedAt: Temporal.Instant;
    readonly publishedAt: Temporal.Instant | null;
  }[];
}

export function showcaseIdOf(value: unknown): Id<'StorefrontShowcase'> | null {
  if (typeof value !== 'string') return null;
  const parsed = parseId<'StorefrontShowcase'>(value);
  return parsed.ok ? parsed.value : null;
}

const parseInstant = (value: string): Temporal.Instant => Temporal.Instant.from(value);

function versionView(
  content: ShowcaseContent,
  version: ShowcaseVersionRecord,
): ShowcaseVersionView {
  return {
    id: version.id,
    versionNo: version.versionNo,
    config: readConfig(content, version.config),
    items: version.items,
    updatedAt: version.updatedAt,
    publishedAt: version.publishedAt,
  };
}

export function summaryOf(showcase: ShowcaseRecord, now: Temporal.Instant): ShowcaseSummaryView {
  return {
    id: showcase.id,
    content: showcase.content,
    internalName: showcase.internalName,
    status: showcaseStatusOf(showcase, now),
    startsAt: showcase.startsAt,
    endsAt: showcase.endsAt,
    recurrence: showcase.recurrence,
    hasDraft: showcase.draftVersionId !== null,
    updatedAt: showcase.updatedAt,
  };
}

/** The detail of a showcase as it now stands, read inside the caller's unit. */
async function detailOf(
  deps: StorefrontDependencies,
  context: CallContext,
  id: Id<'StorefrontShowcase'>,
): Promise<ShowcaseDetailView> {
  const market = context.market;
  const showcase = (await deps.showcases.findShowcase(market, id))!;
  const read = async (versionId: Id<'StorefrontShowcaseVersion'> | null) =>
    versionId === null ? null : await deps.showcases.findVersion(market, showcase.id, versionId);
  const draftRow = await read(showcase.draftVersionId);
  const liveRow = await read(showcase.liveVersionId);
  const draft = draftRow === null ? null : versionView(showcase.content, draftRow);
  const uses = await deps.showcases.usesOf(market, showcase.id);
  const versions = await deps.showcases.versions(market, showcase.id, MAX_SHOWCASE_VERSIONS_SHOWN);
  return {
    ...summaryOf(showcase, deps.clock.now()),
    draft,
    live: liveRow === null ? null : versionView(showcase.content, liveRow),
    checks:
      draft?.config == null
        ? []
        : blockingFirst([
            ...draftChecks(draft.config, draft.items),
            ...placementChecks(draft.config, uses),
          ]),
    blockedFields:
      draft?.config == null
        ? []
        : blockedPaths(checkedTexts(draft.config), deps.blockedWords.termsFor(market)),
    usedOn: uses.map((use) => ({
      pageId: use.pageId,
      path: pathOf({ kind: use.pageKind, systemKey: use.systemKey, slug: use.slug }),
      title: use.pageTitle,
      slot: use.slotKey,
      position: use.sortOrder + 1,
      state: use.versionState,
      enabled: use.enabled,
    })),
    versions: versions.map((v) => ({
      id: v.id,
      versionNo: v.versionNo,
      updatedAt: v.updatedAt,
      publishedAt: v.publishedAt,
    })),
  };
}

/** Locks a showcase for change: found in this Market, not archived. */
async function lockForChange(
  deps: StorefrontDependencies,
  context: CallContext,
  idInput: unknown,
): Promise<
  | { readonly ok: true; readonly showcase: ShowcaseRecord }
  | { readonly ok: false; readonly error: ShowcaseFailure }
> {
  const id = showcaseIdOf(idInput);
  if (id === null) return { ok: false, error: { code: 'storefront.showcase-not-found' } };
  const showcase = await deps.showcases.lockShowcase(context.market, id);
  if (showcase === null) return { ok: false, error: { code: 'storefront.showcase-not-found' } };
  if (showcase.state === 'archived') {
    return { ok: false, error: { code: 'storefront.showcase-archived' } };
  }
  return { ok: true, showcase };
}

/** Inserts the next version of a showcase as its draft. */
async function insertDraft(
  deps: StorefrontDependencies,
  context: CallContext,
  showcase: Pick<ShowcaseRecord, 'id' | 'content'>,
  config: ShowcaseConfig,
  items: ShowcaseItems,
  stamp: ShowcaseStamp,
): Promise<
  | { readonly ok: true; readonly id: Id<'StorefrontShowcaseVersion'>; readonly versionNo: number }
  | { readonly ok: false; readonly error: ShowcaseFailure }
> {
  const last = await deps.showcases.lastVersionNo(context.market, showcase.id);
  if (last >= MAX_VERSIONS_PER_SHOWCASE) {
    return { ok: false, error: { code: 'storefront.showcase-version-limit' } };
  }
  const id = deps.ids.next<'StorefrontShowcaseVersion'>();
  await deps.showcases.insertVersion(
    context.market,
    {
      id,
      showcaseId: showcase.id,
      versionNo: last + 1,
      content: showcase.content,
      layout: config.layout,
      sourceKind: config.source.kind,
      config: storedConfig(config),
      items,
    },
    stamp,
  );
  return { ok: true, id, versionNo: last + 1 };
}

/**
 * Notes, in the change's unit, that the showcase's translatable words may have changed: storefront's
 * own subscriber then syncs them to the languages module (`showcase.<id>.*`). Numbered with the
 * row version of the change, so two changes never share an event version.
 */
async function noteTextsChanged(
  deps: StorefrontDependencies,
  context: CallContext,
  showcase: Pick<ShowcaseRecord, 'id' | 'rowVersion'>,
  at: Temporal.Instant,
): Promise<void> {
  await deps.outbox.append(context, [
    StorefrontShowcaseTextsChangedEvent.record({
      aggregateId: showcase.id,
      aggregateVersion: showcase.rowVersion,
      occurredAt: at,
      payload: {},
    }),
  ]);
}

const stampOf = (deps: StorefrontDependencies, context: CallContext): ShowcaseStamp | null => {
  const admin = adminOf(context);
  return admin === null ? null : { at: deps.clock.now(), by: admin.accountId };
};

/** The draft texts a certification claim is looked for in, by path (empty texts left out). */
const claimTextsOf = (config: ShowcaseConfig): [string, string][] =>
  Object.entries(checkedTexts(config)).filter(
    (entry): entry is [string, string] => entry[1] !== null && entry[1].trim() !== '',
  );

const blockingFirst = (checks: readonly ShowcaseCheck[]): ShowcaseCheck[] => [
  ...checks.filter((check) => check.severity === 'block'),
  ...checks.filter((check) => check.severity === 'warn'),
];

/**
 * The certification claims of a draft's texts (design section 7): certification's own matcher over
 * the Market's claim terms, every type and locale. Unavailable blocks a publish (fail closed). Never
 * called inside a unit of work: the facade opens a read-only unit of its own.
 */
async function certificationChecks(
  deps: StorefrontDependencies,
  context: CallContext,
  config: ShowcaseConfig,
): Promise<ShowcaseCheck[]> {
  const texts = claimTextsOf(config);
  if (texts.length === 0) return [];
  const found = await deps.claimTerms.find(
    context,
    texts.map(([, text]) => text),
  );
  if (!found.ok) return [{ code: 'claim-check-unavailable', severity: 'block', path: 'config' }];
  return texts.flatMap(([path], index) =>
    found.value[index] === true
      ? [{ code: 'title-claims-certification', severity: 'block' as const, path }]
      : [],
  );
}

/** A detail answered with the certification checks of its draft added (after the unit). */
async function withClaims(
  deps: StorefrontDependencies,
  context: CallContext,
  result: Result<ShowcaseDetailView, ShowcaseFailure>,
): Promise<Result<ShowcaseDetailView, ShowcaseFailure>> {
  const config = result.ok ? result.value.draft?.config : null;
  if (!result.ok || config == null) return result;
  const extra = await certificationChecks(deps, context, config);
  if (extra.length === 0) return result;
  return ok({ ...result.value, checks: blockingFirst([...extra, ...result.value.checks]) });
}

/**
 * Before a published showcase goes back in front of buyers (resume, or a new window), its live
 * version's text is matched against today's certification claim terms again: the terms may have
 * changed since the publish. Read in a read-only unit first (the facade opens a unit of its own);
 * the live version is final, so the text checked is the text served. Null when nothing blocks or
 * there is no live version (the change itself then answers).
 */
async function liveClaimRefusal(
  deps: StorefrontDependencies,
  context: CallContext,
  showcaseInput: unknown,
): Promise<ShowcaseFailure | null> {
  const id = showcaseIdOf(showcaseInput);
  if (id === null) return null;
  const read = await deps.unitOfWork.run<ShowcaseConfig | null, ShowcaseFailure>(
    context.market,
    async () => {
      const showcase = await deps.showcases.findShowcase(context.market, id);
      if (showcase === null || showcase.liveVersionId === null) return ok(null);
      const live = await deps.showcases.findVersion(context.market, id, showcase.liveVersionId);
      return ok(live === null ? null : readConfig(showcase.content, live.config));
    },
    { readOnly: true },
  );
  if (!read.ok || read.value === null) return null;
  const checks = await certificationChecks(deps, context, read.value);
  return checks.length === 0 ? null : { code: 'storefront.showcase-checks-failed', checks };
}

/** An editor creates a showcase of one content type; its first version is the default draft. */
async function createShowcaseInUnit(
  deps: StorefrontDependencies,
  context: CallContext,
  body: unknown,
): Promise<Result<ShowcaseDetailView, ShowcaseFailure>> {
  const stamp = stampOf(deps, context);
  if (stamp === null) return err({ code: 'access.denied' });
  const parsed = parseNewShowcase(body);
  if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.problems });
  return deps.unitOfWork.run<ShowcaseDetailView, ShowcaseFailure>(context.market, async () => {
    const showcase = await insertShowcase(deps, context, parsed.value, stamp);
    const inserted = await insertDraft(
      deps,
      context,
      showcase,
      defaultConfig(parsed.value.content),
      NO_ITEMS,
      stamp,
    );
    if (!inserted.ok) return err(inserted.error);
    await deps.showcases.updateShowcase(
      context.market,
      showcase.id,
      { draftVersionId: inserted.id },
      stamp,
    );
    await deps.audit.record(
      context,
      StorefrontShowcaseCreated.entry(showcase.id, {
        after: { content: showcase.content, copied: false },
      }),
    );
    return ok(await detailOf(deps, context, showcase.id));
  });
}

async function insertShowcase(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly internalName: string; readonly content: ShowcaseContent },
  stamp: ShowcaseStamp,
  window: ShowcaseWindow = { startsAt: null, endsAt: null },
): Promise<ShowcaseRecord> {
  const showcase: ShowcaseRecord = {
    id: deps.ids.next<'StorefrontShowcase'>(),
    content: input.content,
    internalName: input.internalName,
    state: 'draft',
    startsAt: window.startsAt,
    endsAt: window.endsAt,
    recurrence: window.recurrence ?? null,
    liveVersionId: null,
    draftVersionId: null,
    stateCounter: 0,
    rowVersion: 1,
    publishedAt: null,
    createdAt: stamp.at,
    updatedAt: stamp.at,
  };
  await deps.showcases.insertShowcase(context.market, showcase, stamp.by);
  return showcase;
}

/**
 * The recurrence a showcase has after `window` is applied (undefined in it keeps the stored one),
 * and the problems of that pair: a recurrence needs an end date, and Ramadan or Eid a start date
 * too. Checked against the locked row, so a window change cannot drop the end of a recurring one.
 */
function recurrenceAfter(
  showcase: ShowcaseRecord,
  window: ShowcaseWindow,
  path: string,
): { readonly recurrence: ShowcaseRecurrence | null; readonly problems: Problems } {
  const recurrence = window.recurrence === undefined ? showcase.recurrence : window.recurrence;
  const problems: Problems = [];
  // A stored one that could not be read is never written back: the admin sets or removes it.
  if (recurrence === UNREADABLE_RECURRENCE) {
    problems.push({ path: at(path, 'recurrence'), code: 'unreadable' });
    return { recurrence, problems };
  }
  if (recurrence !== null) recurrenceWindowProblems(problems, path, recurrence, window);
  return { recurrence, problems };
}

const samePins = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, index) => id === b[index]);

/**
 * An editor saves the draft: the whole body again (settings and item lists), changed in place.
 * When the showcase has a live version and no draft, the draft is a new version. A window comes
 * with the draft only while the showcase was never published (then it is not live anywhere).
 */
async function updateShowcaseDraftInUnit(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly showcase: unknown; readonly body: unknown },
): Promise<Result<ShowcaseDetailView, ShowcaseFailure>> {
  const stamp = stampOf(deps, context);
  if (stamp === null) return err({ code: 'access.denied' });
  return deps.unitOfWork.run<ShowcaseDetailView, ShowcaseFailure>(context.market, async () => {
    const locked = await lockForChange(deps, context, input?.showcase);
    if (!locked.ok) return err(locked.error);
    const showcase = locked.showcase;
    const parsed = parseDraft(showcase.content, input.body, parseInstant);
    if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.problems });
    const draft = parsed.value;
    if (draft.window !== undefined && showcase.publishedAt !== null) {
      return err({ code: 'storefront.showcase-window-published' } as const);
    }
    const recurring =
      draft.window === undefined ? null : recurrenceAfter(showcase, draft.window, 'window');
    if (recurring !== null && recurring.problems.length > 0) {
      return err({ code: 'validation.failed', fields: recurring.problems });
    }
    const before = showcase.draftVersionId ?? showcase.liveVersionId;
    const previous =
      before === null
        ? null
        : await deps.showcases.findVersion(context.market, showcase.id, before);
    // Saved by someone else since the editor loaded it: refuse rather than overwrite (the panel sends
    // the `updatedAt` it read; a caller that sends none keeps the old last-save-wins).
    if (
      draft.expectedUpdatedAt !== undefined &&
      previous !== null &&
      !sameInstant(previous.updatedAt, draft.expectedUpdatedAt)
    ) {
      return err({ code: 'storefront.showcase-draft-changed' } as const);
    }
    let versionNo: number;
    let draftVersionId: Id<'StorefrontShowcaseVersion'> | undefined;
    if (showcase.draftVersionId !== null) {
      await deps.showcases.updateDraftVersion(
        context.market,
        showcase,
        showcase.draftVersionId,
        {
          layout: draft.config.layout,
          sourceKind: draft.config.source.kind,
          config: storedConfig(draft.config),
          items: draft.items,
        },
        stamp,
      );
      versionNo = previous?.versionNo ?? 0;
    } else {
      // The live version is final: the first save after a publish starts the next version.
      const inserted = await insertDraft(deps, context, showcase, draft.config, draft.items, stamp);
      if (!inserted.ok) return err(inserted.error);
      versionNo = inserted.versionNo;
      draftVersionId = inserted.id;
    }
    await deps.showcases.updateShowcase(
      context.market,
      showcase.id,
      {
        ...(draft.internalName !== null ? { internalName: draft.internalName } : {}),
        ...(draft.window !== undefined && recurring !== null
          ? {
              startsAt: draft.window.startsAt,
              endsAt: draft.window.endsAt,
              recurrence: recurring.recurrence,
            }
          : {}),
        ...(draftVersionId !== undefined ? { draftVersionId } : {}),
      },
      stamp,
    );
    await deps.audit.record(
      context,
      StorefrontShowcaseDraftChanged.entry(showcase.id, {
        after: {
          versionNo,
          layout: draft.config.layout,
          chosenCount: draft.items.chosen.length,
          pinnedCount: draft.items.pinned.length,
          excludedCount: draft.items.excluded.length,
          pinsChanged: !samePins(previous?.items.pinned ?? [], draft.items.pinned),
        },
      }),
    );
    if (draft.window !== undefined) {
      await deps.audit.record(
        context,
        StorefrontShowcaseWindowChanged.entry(showcase.id, {
          after: {
            hasStart: draft.window.startsAt !== null,
            hasEnd: draft.window.endsAt !== null,
            recurring: recurring?.recurrence != null,
            live: false,
          },
        }),
      );
    }
    // A never-published showcase can be translated before its first publish (design v5 section
    // 5): its draft's words are the ones to translate. A live showcase's words change on publish.
    if (showcase.publishedAt === null) await noteTextsChanged(deps, context, showcase, stamp.at);
    return ok(await detailOf(deps, context, showcase.id));
  });
}

async function viewShowcaseInUnit(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly showcase: unknown },
): Promise<Result<ShowcaseDetailView, ShowcaseFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const id = showcaseIdOf(input?.showcase);
  if (id === null) return err({ code: 'storefront.showcase-not-found' });
  return deps.unitOfWork.run<ShowcaseDetailView, ShowcaseFailure>(
    context.market,
    async () => {
      const showcase = await deps.showcases.findShowcase(context.market, id);
      if (showcase === null) return err({ code: 'storefront.showcase-not-found' } as const);
      return ok(await detailOf(deps, context, id));
    },
    { readOnly: true },
  );
}

/** What a publish names: the draft the admin reviewed, and when it was last saved. */
export interface Reviewed {
  readonly versionId: Id<'StorefrontShowcaseVersion'>;
  readonly updatedAt: Temporal.Instant;
}

export function reviewedOf(body: unknown): Reviewed | Problems {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return [{ path: '', code: 'type' }];
  }
  const record = body as Record<string, unknown>;
  const extra = Object.keys(record).filter((key) => key !== 'versionId' && key !== 'updatedAt');
  if (extra.length > 0) {
    return extra.slice(0, 5).map((key) => ({ path: key.slice(0, 64), code: 'unknown-field' }));
  }
  const problems: { path: string; code: string }[] = [];
  const parsed =
    typeof record.versionId === 'string'
      ? parseId<'StorefrontShowcaseVersion'>(record.versionId)
      : null;
  if (parsed === null || !parsed.ok) problems.push({ path: 'versionId', code: 'format' });
  let updatedAt: Temporal.Instant | null = null;
  if (typeof record.updatedAt === 'string' && record.updatedAt.length <= 40) {
    try {
      updatedAt = parseInstant(record.updatedAt);
    } catch {
      updatedAt = null;
    }
  }
  if (updatedAt === null) problems.push({ path: 'updatedAt', code: 'format' });
  return problems.length > 0 || parsed === null || !parsed.ok || updatedAt === null
    ? problems
    : { versionId: parsed.value, updatedAt };
}

const sameInstant = (a: Temporal.Instant, b: Temporal.Instant): boolean =>
  a.epochMilliseconds === b.epochMilliseconds;

const ended = (showcase: ShowcaseRecord, now: Temporal.Instant): boolean =>
  showcase.endsAt !== null && now.epochMilliseconds >= showcase.endsAt.epochMilliseconds;

/**
 * A platform admin publishes the draft they reviewed (its version id and last save; a draft saved
 * since then is refused, as with pages). A blocking check (a title that claims a discount, a
 * deadline, "cheapest" or a certification; unreadable custom colours; too few chosen items)
 * refuses it. The version is then final, and buyers see it at their next load (the state counter
 * rises).
 */
export async function publishShowcase(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly showcase: unknown; readonly body: unknown },
): Promise<Result<ShowcaseDetailView, ShowcaseFailure>> {
  const stamp = stampOf(deps, context);
  if (stamp === null) return err({ code: 'access.denied' });
  const reviewed = reviewedOf(input?.body);
  if (Array.isArray(reviewed)) return err({ code: 'validation.failed', fields: reviewed });
  const id = showcaseIdOf(input?.showcase);
  if (id === null) return err({ code: 'storefront.showcase-not-found' });
  const prepared = await prepareShowcasePublish(deps, context, id, reviewed);
  if (!prepared.ok) return prepared;
  const published = await deps.unitOfWork.run<ShowcaseDetailView, ShowcaseFailure>(
    context.market,
    async () => {
      const done = await publishPreparedShowcase(deps, context, prepared.value, stamp);
      if (!done.ok) return done;
      return ok(await detailOf(deps, context, done.value.id));
    },
  );
  return withClaims(deps, context, published);
}

/** A showcase draft the admin reviewed, with its certification claims already matched. */
export interface PreparedShowcasePublish {
  readonly id: Id<'StorefrontShowcase'>;
  readonly reviewed: Reviewed;
  readonly claims: readonly ShowcaseCheck[];
  /** The save the claims were matched on; null when the showcase had no draft then. */
  readonly checkedAt: Temporal.Instant | null;
}

/**
 * The first half of a showcase publish, outside any write unit: the draft is read in a read-only
 * unit and its texts matched against the certification claim terms (the facade opens a unit of its
 * own, so this never runs inside one). The page publish with its showcases (page editor 1.2) calls
 * it once per ticked showcase before its own write unit.
 */
export async function prepareShowcasePublish(
  deps: StorefrontDependencies,
  context: CallContext,
  id: Id<'StorefrontShowcase'>,
  reviewed: Reviewed,
): Promise<Result<PreparedShowcasePublish, ShowcaseFailure>> {
  const read = await deps.unitOfWork.run<
    { readonly content: ShowcaseContent; readonly draft: ShowcaseVersionRecord | null },
    ShowcaseFailure
  >(
    context.market,
    async () => {
      const showcase = await deps.showcases.findShowcase(context.market, id);
      if (showcase === null) return err({ code: 'storefront.showcase-not-found' } as const);
      const draft =
        showcase.draftVersionId === null
          ? null
          : await deps.showcases.findVersion(context.market, id, showcase.draftVersionId);
      return ok({ content: showcase.content, draft });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const checkedConfig =
    read.value.draft === null ? null : readConfig(read.value.content, read.value.draft.config);
  const claims =
    checkedConfig === null ? [] : await certificationChecks(deps, context, checkedConfig);
  return ok({ id, reviewed, claims, checkedAt: read.value.draft?.updatedAt ?? null });
}

/**
 * The second half of a showcase publish, inside the caller's write unit: the showcase row is
 * locked, the draft must be the one reviewed and checked, nothing may block, and the draft becomes
 * the live version (audited, texts noted for translation in the same unit). A refusal leaves the
 * caller's unit to roll back. Answers the showcase as it was locked.
 */
export async function publishPreparedShowcase(
  deps: StorefrontDependencies,
  context: CallContext,
  prepared: PreparedShowcasePublish,
  stamp: ShowcaseStamp,
): Promise<Result<ShowcaseRecord, ShowcaseFailure>> {
  const { reviewed, claims, checkedAt } = prepared;
  const locked = await lockForChange(deps, context, prepared.id);
  if (!locked.ok) return err(locked.error);
  const showcase = locked.showcase;
  if (showcase.draftVersionId === null) {
    return err({ code: 'storefront.showcase-no-draft' } as const);
  }
  if (showcase.draftVersionId !== reviewed.versionId) {
    return err({ code: 'storefront.showcase-draft-changed' } as const);
  }
  if (ended(showcase, stamp.at)) return err({ code: 'storefront.showcase-ended' } as const);
  const draft = await deps.showcases.findVersion(
    context.market,
    showcase.id,
    showcase.draftVersionId,
  );
  const config = draft === null ? null : readConfig(showcase.content, draft.config);
  if (draft === null || config === null) {
    return err({
      code: 'validation.failed',
      fields: [{ path: 'config', code: 'invalid' }],
    } as const);
  }
  // The draft changes in place: the admin's review and the claim check are of this save only.
  if (
    !sameInstant(draft.updatedAt, reviewed.updatedAt) ||
    checkedAt === null ||
    !sameInstant(draft.updatedAt, checkedAt)
  ) {
    return err({ code: 'storefront.showcase-draft-changed' } as const);
  }
  const blocking = blockingFirst([
    ...claims,
    ...draftChecks(config, draft.items),
    ...placementChecks(config, await deps.showcases.usesOf(context.market, showcase.id)),
  ]).filter((check) => check.severity === 'block');
  if (blocking.length > 0) {
    return err({ code: 'storefront.showcase-checks-failed', checks: blocking } as const);
  }
  await deps.showcases.markPublished(context.market, draft.id, stamp);
  await deps.showcases.updateShowcase(
    context.market,
    showcase.id,
    {
      // A paused showcase stays paused: a publish changes what it shows, not whether it shows.
      state: showcase.state === 'paused' ? 'paused' : 'live',
      liveVersionId: draft.id,
      draftVersionId: null,
      ...(showcase.publishedAt === null ? { publishedAt: stamp.at } : {}),
      bumpState: true,
    },
    stamp,
  );
  await deps.audit.record(
    context,
    StorefrontShowcasePublished.entry(showcase.id, {
      after: { versionNo: draft.versionNo, pinnedCount: draft.items.pinned.length },
    }),
  );
  await noteTextsChanged(deps, context, showcase, stamp.at);
  return ok(showcase);
}

/**
 * A related source (or fallback) needs the product page (related products design v2, section 7):
 * a version that uses one is not published while a page of another template holds the showcase.
 * The page side refuses the same placement; both run under the showcase's row lock.
 */
function placementChecks(config: ShowcaseConfig, uses: readonly ShowcaseUse[]): ShowcaseCheck[] {
  if (!usesRelatedSource(config)) return [];
  // A read cut at its limit may hide a page of another template: blocked (fail closed).
  const elsewhere =
    uses.length >= SHOWCASE_USES_READ_LIMIT ||
    uses.some(
      (use) =>
        use.systemKey === null ||
        SYSTEM_PAGES.get(use.systemKey)?.templateKey !== RELATED_TEMPLATE_KEY,
    );
  return elsewhere
    ? [
        {
          code: 'needs-product-page',
          severity: 'block',
          path: isRelatedSource(config.source.kind) ? 'config.source.kind' : 'config.fallback',
        },
      ]
    : [];
}

async function liveVersionNo(
  deps: StorefrontDependencies,
  context: CallContext,
  showcase: ShowcaseRecord,
): Promise<number> {
  if (showcase.liveVersionId === null) return 0;
  const version = await deps.showcases.findVersion(
    context.market,
    showcase.id,
    showcase.liveVersionId,
  );
  return version?.versionNo ?? 0;
}

/** An editor with the pause key stops a live showcase on every page at once. */
async function pauseShowcaseInUnit(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly showcase: unknown },
): Promise<Result<ShowcaseDetailView, ShowcaseFailure>> {
  const stamp = stampOf(deps, context);
  if (stamp === null) return err({ code: 'access.denied' });
  return deps.unitOfWork.run<ShowcaseDetailView, ShowcaseFailure>(context.market, async () => {
    const locked = await lockForChange(deps, context, input?.showcase);
    if (!locked.ok) return err(locked.error);
    const showcase = locked.showcase;
    if (showcase.state !== 'live') return err({ code: 'storefront.showcase-not-live' } as const);
    await deps.showcases.updateShowcase(
      context.market,
      showcase.id,
      { state: 'paused', bumpState: true },
      stamp,
    );
    await deps.audit.record(
      context,
      StorefrontShowcasePaused.entry(showcase.id, {
        after: { versionNo: await liveVersionNo(deps, context, showcase) },
      }),
    );
    return ok(await detailOf(deps, context, showcase.id));
  });
}

/** A platform admin resumes a paused showcase whose window has not ended. */
async function resumeShowcaseInUnit(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly showcase: unknown },
): Promise<Result<ShowcaseDetailView, ShowcaseFailure>> {
  const stamp = stampOf(deps, context);
  if (stamp === null) return err({ code: 'access.denied' });
  return deps.unitOfWork.run<ShowcaseDetailView, ShowcaseFailure>(context.market, async () => {
    const locked = await lockForChange(deps, context, input?.showcase);
    if (!locked.ok) return err(locked.error);
    const showcase = locked.showcase;
    if (showcase.state !== 'paused')
      return err({ code: 'storefront.showcase-not-paused' } as const);
    if (ended(showcase, stamp.at)) return err({ code: 'storefront.showcase-ended' } as const);
    await deps.showcases.updateShowcase(
      context.market,
      showcase.id,
      { state: 'live', bumpState: true },
      stamp,
    );
    await deps.audit.record(
      context,
      StorefrontShowcaseResumed.entry(showcase.id, {
        after: { versionNo: await liveVersionNo(deps, context, showcase) },
      }),
    );
    return ok(await detailOf(deps, context, showcase.id));
  });
}

/**
 * A platform admin changes the window (publish key): of a published showcase, which buyers may
 * already see, or of a draft. Either end may be open.
 */
async function changeShowcaseWindowInUnit(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly showcase: unknown; readonly body: unknown },
): Promise<Result<ShowcaseDetailView, ShowcaseFailure>> {
  const stamp = stampOf(deps, context);
  if (stamp === null) return err({ code: 'access.denied' });
  const parsed = parseWindow(input?.body, parseInstant, '');
  if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.problems });
  const window = parsed.value;
  return deps.unitOfWork.run<ShowcaseDetailView, ShowcaseFailure>(context.market, async () => {
    const locked = await lockForChange(deps, context, input?.showcase);
    if (!locked.ok) return err(locked.error);
    const showcase = locked.showcase;
    const published = showcase.liveVersionId !== null;
    const recurring = recurrenceAfter(showcase, window, '');
    if (recurring.problems.length > 0) {
      return err({ code: 'validation.failed', fields: recurring.problems });
    }
    await deps.showcases.updateShowcase(
      context.market,
      showcase.id,
      {
        startsAt: window.startsAt,
        endsAt: window.endsAt,
        recurrence: recurring.recurrence,
        bumpState: published,
      },
      stamp,
    );
    await deps.audit.record(
      context,
      StorefrontShowcaseWindowChanged.entry(showcase.id, {
        after: {
          hasStart: window.startsAt !== null,
          hasEnd: window.endsAt !== null,
          recurring: recurring.recurrence !== null,
          live: published,
        },
      }),
    );
    return ok(await detailOf(deps, context, showcase.id));
  });
}

/**
 * A platform admin archives a showcase: never served again, no further change. Refused while a
 * published page still holds it (the page must drop it first, design section 8); a page draft
 * that holds it cannot be published afterwards.
 */
async function archiveShowcaseInUnit(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly showcase: unknown },
): Promise<Result<ShowcaseDetailView, ShowcaseFailure>> {
  const stamp = stampOf(deps, context);
  if (stamp === null) return err({ code: 'access.denied' });
  return deps.unitOfWork.run<ShowcaseDetailView, ShowcaseFailure>(context.market, async () => {
    const locked = await lockForChange(deps, context, input?.showcase);
    if (!locked.ok) return err(locked.error);
    const showcase = locked.showcase;
    // The page side locks the showcase rows it names before it writes its placements, so this
    // read cannot miss a page publish that is in flight.
    if (await deps.showcases.isOnPublishedPage(context.market, showcase.id)) {
      return err({ code: 'storefront.showcase-in-use' } as const);
    }
    await deps.showcases.updateShowcase(
      context.market,
      showcase.id,
      { state: 'archived', draftVersionId: null, bumpState: true },
      stamp,
    );
    await deps.audit.record(
      context,
      StorefrontShowcaseArchived.entry(showcase.id, {
        after: { wasPublished: showcase.liveVersionId !== null },
      }),
    );
    // An archived showcase's texts leave the translators' list (Obsolete, nothing deleted).
    await noteTextsChanged(deps, context, showcase, stamp.at);
    return ok(await detailOf(deps, context, showcase.id));
  });
}

/**
 * An editor copies a showcase (design v5, «کپی ویترین»): a new draft with the settings and items
 * of the source's draft (or live version), named "Copy of …", placed on no page, with no window.
 * An archived showcase can be copied too.
 */
async function duplicateShowcaseInUnit(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly showcase: unknown },
): Promise<Result<ShowcaseDetailView, ShowcaseFailure>> {
  const stamp = stampOf(deps, context);
  if (stamp === null) return err({ code: 'access.denied' });
  const id = showcaseIdOf(input?.showcase);
  if (id === null) return err({ code: 'storefront.showcase-not-found' });
  return deps.unitOfWork.run<ShowcaseDetailView, ShowcaseFailure>(context.market, async () => {
    const source = await deps.showcases.findShowcase(context.market, id);
    if (source === null) return err({ code: 'storefront.showcase-not-found' } as const);
    const from = source.draftVersionId ?? source.liveVersionId;
    const version =
      from === null ? null : await deps.showcases.findVersion(context.market, id, from);
    const config = version === null ? null : readConfig(source.content, version.config);
    const name = Array.from(`Copy of ${source.internalName}`).slice(0, 80).join('').trim();
    const copy = await insertShowcase(
      deps,
      context,
      { internalName: name, content: source.content },
      stamp,
    );
    const inserted = await insertDraft(
      deps,
      context,
      copy,
      config ?? defaultConfig(source.content),
      config === null || version === null ? NO_ITEMS : version.items,
      stamp,
    );
    if (!inserted.ok) return err(inserted.error);
    await deps.showcases.updateShowcase(
      context.market,
      copy.id,
      { draftVersionId: inserted.id },
      stamp,
    );
    await deps.audit.record(
      context,
      StorefrontShowcaseCreated.entry(copy.id, { after: { content: copy.content, copied: true } }),
    );
    if (config !== null) await noteTextsChanged(deps, context, copy, stamp.at);
    return ok(await detailOf(deps, context, copy.id));
  });
}

// ---- the answers, with the certification claims of the draft ----------------------------------

export async function createShowcase(
  deps: StorefrontDependencies,
  context: CallContext,
  body: unknown,
): Promise<Result<ShowcaseDetailView, ShowcaseFailure>> {
  return withClaims(deps, context, await createShowcaseInUnit(deps, context, body));
}

export async function updateShowcaseDraft(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly showcase: unknown; readonly body: unknown },
): Promise<Result<ShowcaseDetailView, ShowcaseFailure>> {
  return withClaims(deps, context, await updateShowcaseDraftInUnit(deps, context, input));
}

export async function viewShowcase(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly showcase: unknown },
): Promise<Result<ShowcaseDetailView, ShowcaseFailure>> {
  return withClaims(deps, context, await viewShowcaseInUnit(deps, context, input));
}

export async function pauseShowcase(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly showcase: unknown },
): Promise<Result<ShowcaseDetailView, ShowcaseFailure>> {
  return withClaims(deps, context, await pauseShowcaseInUnit(deps, context, input));
}

export async function resumeShowcase(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly showcase: unknown },
): Promise<Result<ShowcaseDetailView, ShowcaseFailure>> {
  if (stampOf(deps, context) === null) return err({ code: 'access.denied' });
  const refusal = await liveClaimRefusal(deps, context, input?.showcase);
  if (refusal !== null) return err(refusal);
  return withClaims(deps, context, await resumeShowcaseInUnit(deps, context, input));
}

export async function changeShowcaseWindow(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly showcase: unknown; readonly body: unknown },
): Promise<Result<ShowcaseDetailView, ShowcaseFailure>> {
  if (stampOf(deps, context) === null) return err({ code: 'access.denied' });
  const refusal = await liveClaimRefusal(deps, context, input?.showcase);
  if (refusal !== null) return err(refusal);
  return withClaims(deps, context, await changeShowcaseWindowInUnit(deps, context, input));
}

export async function archiveShowcase(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly showcase: unknown },
): Promise<Result<ShowcaseDetailView, ShowcaseFailure>> {
  return withClaims(deps, context, await archiveShowcaseInUnit(deps, context, input));
}

export async function duplicateShowcase(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly showcase: unknown },
): Promise<Result<ShowcaseDetailView, ShowcaseFailure>> {
  return withClaims(deps, context, await duplicateShowcaseInUnit(deps, context, input));
}
