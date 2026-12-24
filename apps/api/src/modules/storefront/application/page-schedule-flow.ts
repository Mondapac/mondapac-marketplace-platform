import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { StorefrontPageScheduled, StorefrontPageScheduleRan } from '../domain/audit';
import { StorefrontPageScheduleAlertEvent } from '../domain/events';
import type { Problems } from '../domain/fields';
import {
  isLate,
  localInstant,
  timeProblems,
  type ScheduleAlert,
  type ScheduledShowcase,
  type ScheduleOutcome,
} from '../domain/page-schedule';
import { showcaseRefs } from '../domain/placements';
import { MAX_SHOWCASES_PER_PAGE } from '../domain/showcases';
import { isLegalPage } from '../domain/templates';
import { storedLayout } from '../domain/layout';
import { storedPlacements } from '../domain/placements';
import {
  adminOf,
  checkedContent,
  detailOf,
  isNavigation,
  lockForChange,
  pageRefOf,
  publishPageInUnit,
  reviewedOf as reviewedPageOf,
  type PageDetailView,
  type PageFailure,
} from './page-flow';
import { knownPrograms } from './page-programs';
import type { PageWithShowcasesFailure } from './publish-page-with-showcases-flow';
import type { Stamp } from './ports/page.repository';
import type { ScheduleRecord } from './ports/page-schedule.repository';
import { cancelScheduleInUnit } from './schedule-cancel';
import {
  prepareShowcasePublish,
  publishPreparedShowcase,
  reviewedOf as reviewedShowcaseOf,
  type PreparedShowcasePublish,
  type ShowcaseFailure,
} from './showcase-flow';
import type { StorefrontDependencies } from './storefront-dependencies';

// Scheduled publish with automatic return (page editor design v5, section 8; john's Q3; build PR
// 4.1). An admin with storefront.page.publish freezes the draft they reviewed for a time in the
// Market's zone, with the draft showcases they ticked (then storefront.showcase.publish too), and
// may set a return time. The content is checked now as a publish checks it, and again when the
// worker publishes it through the same `publishPageInUnit`. The worker (system actor, injected
// clock) takes each due schedule in its own unit under the page's row lock and then the schedule's:
// a second run, or a run racing a cancel, finds it no longer due and does nothing.

/** Schedules taken per step in one run; the next run (a minute later) takes the rest. */
const BATCH = 20;

/** The body: the reviewed draft, the two local times and (the showcase route) the ticked ones. */
interface ScheduleBody {
  readonly reviewed: { readonly versionNo: number; readonly updatedAt: Temporal.Instant };
  readonly publishAt: unknown;
  readonly revertAt: unknown;
  readonly showcases: readonly ScheduledShowcase[];
}

function parseBody(
  body: unknown,
  withShowcases: boolean,
):
  | { readonly ok: true; readonly value: ScheduleBody }
  | { readonly ok: false; readonly problems: Problems } {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, problems: [{ path: '', code: 'format' }] };
  }
  const { publishAt, revertAt, showcases, ...page } = body as Record<string, unknown>;
  const problems: { path: string; code: string }[] = [];
  const reviewed = reviewedPageOf(page);
  if (Array.isArray(reviewed)) problems.push(...reviewed);
  // A schedule's own body never carries the publish-now question.
  else if (reviewed.schedule !== undefined)
    problems.push({ path: 'schedule', code: 'unknown-field' });
  if (publishAt === undefined) problems.push({ path: 'publishAt', code: 'required' });
  const ticked: ScheduledShowcase[] = [];
  if (!withShowcases) {
    if (showcases !== undefined) problems.push({ path: 'showcases', code: 'unknown-field' });
  } else if (!Array.isArray(showcases)) {
    problems.push({ path: 'showcases', code: showcases === undefined ? 'required' : 'format' });
  } else if (showcases.length === 0) {
    problems.push({ path: 'showcases', code: 'empty' });
  } else if (showcases.length > MAX_SHOWCASES_PER_PAGE) {
    problems.push({ path: 'showcases', code: 'too-many' });
  } else {
    const seen = new Set<string>();
    showcases.forEach((entry: unknown, index) => {
      const path = `showcases.${index}`;
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
        problems.push({ path, code: 'format' });
        return;
      }
      const { id, ...draft } = entry as Record<string, unknown>;
      const parsedId = typeof id === 'string' ? parseId<'StorefrontShowcase'>(id) : null;
      if (parsedId === null || !parsedId.ok) {
        problems.push({ path: `${path}.id`, code: id === undefined ? 'required' : 'format' });
        return;
      }
      if (seen.has(parsedId.value)) {
        problems.push({ path: `${path}.id`, code: 'duplicate' });
        return;
      }
      seen.add(parsedId.value);
      const one = reviewedShowcaseOf(draft);
      if (Array.isArray(one)) {
        for (const problem of one) {
          problems.push({
            path: problem.path === '' ? path : `${path}.${problem.path}`,
            code: problem.code,
          });
        }
      } else {
        ticked.push({ id: parsedId.value, versionId: one.versionId, updatedAt: one.updatedAt });
      }
    });
  }
  if (problems.length > 0) return { ok: false, problems: problems.slice(0, 20) };
  return {
    ok: true,
    value: {
      reviewed: reviewed as ScheduleBody['reviewed'],
      publishAt,
      revertAt,
      showcases: ticked,
    },
  };
}

/**
 * `storefront.schedule-page` (and `storefront.schedule-page-with-showcases`): freezes the page's
 * draft for `publishAt` (and, optionally, the return at `revertAt`), both `YYYY-MM-DDTHH:mm` in the
 * Market's zone. Refused for a legal page, the navigation, a page that already has a schedule, a
 * return with nothing live to return to, and content a publish would refuse now. A ticked showcase
 * must be one the draft shows and still be the draft reviewed. Audited.
 */
export async function schedulePage(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly page: unknown; readonly body: unknown },
  withShowcases: boolean,
): Promise<Result<PageDetailView, PageWithShowcasesFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const ref = pageRefOf(input?.page);
  if (ref === null || isNavigation(ref)) return err({ code: 'storefront.page-not-found' });
  if (deps.schedules === undefined) return err({ code: 'access.unavailable' });
  const schedules = deps.schedules;
  const parsed = parseBody(input?.body, withShowcases);
  if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.problems });
  // The Market's zone: the admin's times are wall-clock times there (ADR-0005).
  const zone = deps.zones?.zoneOf(context.market.marketId) ?? null;
  if (zone === null) return err({ code: 'access.unavailable' });
  const now = deps.clock.now();
  const problems: { path: string; code: string }[] = [];
  const publishAt = localInstant(parsed.value.publishAt, zone);
  if (!publishAt.ok) problems.push({ path: 'publishAt', code: publishAt.code });
  const revert =
    parsed.value.revertAt === undefined || parsed.value.revertAt === null
      ? null
      : localInstant(parsed.value.revertAt, zone);
  if (revert !== null && !revert.ok) problems.push({ path: 'revertAt', code: revert.code });
  if (publishAt.ok && (revert === null || revert.ok)) {
    problems.push(...timeProblems(now, publishAt.instant, revert === null ? null : revert.instant));
  }
  if (problems.length > 0) return err({ code: 'validation.failed', fields: problems });
  const at = (publishAt as { readonly instant: Temporal.Instant }).instant;
  const revertAt =
    revert === null ? null : (revert as { readonly instant: Temporal.Instant }).instant;
  const stamp: Stamp = { at: now, by: admin.accountId };
  const programs = await knownPrograms(deps, context);

  return deps.unitOfWork.run<PageDetailView, PageWithShowcasesFailure>(context.market, async () => {
    const locked = await lockForChange(deps, context, ref, stamp, false);
    if (!locked.ok) return err(locked.error);
    const page = locked.page;
    if (isLegalPage(page)) return err({ code: 'storefront.page-legal-not-scheduled' } as const);
    const draft = await deps.pages.findDraft(context.market, page.id);
    if (draft === null) return err({ code: 'storefront.nothing-to-publish' } as const);
    const reviewed = parsed.value.reviewed;
    if (draft.versionNo !== reviewed.versionNo || !draft.updatedAt.equals(reviewed.updatedAt)) {
      return err({ code: 'storefront.draft-changed' } as const);
    }
    if ((await schedules.findActive(context.market, page.id)) !== null) {
      return err({ code: 'storefront.page-already-scheduled' } as const);
    }
    if (revertAt !== null && (await deps.pages.findPublished(context.market, page.id)) === null) {
      return err({
        code: 'validation.failed',
        fields: [{ path: 'revertAt', code: 'nothing-to-return-to' }],
      } as const);
    }
    const checked = await checkedContent(deps, context, page, draft, programs);
    if (checked.problems.length > 0) {
      return err({ code: 'validation.failed', fields: checked.problems } as const);
    }
    // Only a showcase the frozen draft shows, still at the draft the admin reviewed.
    const onPage = new Set(showcaseRefs(checked.content.placements).map((one) => one.showcaseId));
    for (const one of parsed.value.showcases) {
      const refused = await tickedShowcaseRefusal(deps, context, one, onPage);
      if (refused !== null) {
        const found = await deps.showcases.findShowcase(
          context.market,
          one.id as Id<'StorefrontShowcase'>,
        );
        return err(refusedShowcase(one.id, found?.internalName ?? null, refused));
      }
    }
    await schedules.insert(context.market, {
      id: deps.ids.next<'StorefrontPageSchedule'>(),
      pageId: page.id,
      sourceVersionId: draft.id,
      sourceVersionNo: draft.versionNo,
      sourceUpdatedAt: draft.updatedAt,
      // Frozen as checked now: what the worker publishes is what the admin saw in the dialog.
      placements: storedPlacements(checked.content.placements),
      layout: checked.content.layout === null ? null : storedLayout(checked.content.layout),
      layoutRevision: draft.layoutRevision,
      settings: draft.settings ?? null,
      showcases: parsed.value.showcases,
      publishAt: at,
      revertAt,
      timeZone: zone,
      createdAt: now,
      createdBy: admin.accountId,
    });
    await deps.audit.record(
      context,
      StorefrontPageScheduled.entry(page.id, {
        after: {
          versionNo: draft.versionNo,
          showcaseCount: parsed.value.showcases.length,
          hasReturn: revertAt !== null,
        },
      }),
    );
    return ok((await detailOf(deps, context, { kind: 'id', id: page.id }))!);
  });
}

/** Why a ticked showcase cannot go with the schedule, as the showcase publish would say it. */
async function tickedShowcaseRefusal(
  deps: StorefrontDependencies,
  context: CallContext,
  one: ScheduledShowcase,
  onPage: ReadonlySet<string>,
): Promise<ShowcaseFailure | null> {
  if (!onPage.has(one.id)) return { code: 'storefront.showcase-not-found' };
  const id = one.id as Id<'StorefrontShowcase'>;
  const showcase = await deps.showcases.findShowcase(context.market, id);
  if (showcase === null) return { code: 'storefront.showcase-not-found' };
  if (showcase.state === 'archived') return { code: 'storefront.showcase-archived' };
  if (showcase.draftVersionId === null) return { code: 'storefront.showcase-no-draft' };
  if (showcase.draftVersionId !== one.versionId)
    return { code: 'storefront.showcase-draft-changed' };
  const draft = await deps.showcases.findVersion(context.market, id, showcase.draftVersionId);
  if (draft === null || draft.updatedAt.epochMilliseconds !== one.updatedAt.epochMilliseconds) {
    return { code: 'storefront.showcase-draft-changed' };
  }
  return null;
}

function refusedShowcase(
  id: string,
  name: string | null,
  failure: ShowcaseFailure,
): PageWithShowcasesFailure {
  return {
    code: 'storefront.page-showcase-refused',
    showcase: {
      id,
      name,
      code: failure.code,
      ...(failure.code === 'storefront.showcase-checks-failed'
        ? { checks: failure.checks.map((check) => ({ code: check.code, path: check.path })) }
        : {}),
    },
  };
}

/**
 * `storefront.cancel-page-schedule`: cancels the page's waiting schedule, or the automatic return
 * of one that has published (the version it put up stays). Audited.
 */
export async function cancelPageSchedule(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly page: unknown; readonly schedule: unknown },
): Promise<Result<PageDetailView, PageFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const ref = pageRefOf(input?.page);
  if (ref === null || isNavigation(ref)) return err({ code: 'storefront.page-not-found' });
  const scheduleId =
    typeof input?.schedule === 'string' ? parseId<'StorefrontPageSchedule'>(input.schedule) : null;
  if (scheduleId === null || !scheduleId.ok) return err({ code: 'storefront.schedule-not-found' });
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<PageDetailView, PageFailure>(context.market, async () => {
    // An archived page has no active schedule (the archive cancelled it): not found either way.
    const locked = await lockForChange(deps, context, ref, stamp, false);
    if (!locked.ok) return err(locked.error);
    const done = await cancelScheduleInUnit(
      deps,
      context,
      locked.page,
      { id: scheduleId.value },
      stamp,
    );
    if (!done) return err({ code: 'storefront.schedule-not-found' } as const);
    return ok((await detailOf(deps, context, { kind: 'id', id: locked.page.id }))!);
  });
}

/** What one worker run did, for its log line. */
export interface ScheduleRunReport {
  readonly published: number;
  readonly returned: number;
  readonly skipped: number;
  readonly failed: number;
}

/**
 * `storefront.run-page-schedules` (system): publishes every schedule whose time has come and puts
 * back every page whose return time has come, each in its own unit. A publish more than 15 minutes
 * late is still done and alerts; one whose return time has also passed publishes nothing and
 * alerts. A return is skipped (and alerts) when the version live is no longer the one the schedule
 * put up. A refused step is rolled back, then recorded on the schedule with an alert.
 */
export async function runPageSchedules(
  deps: StorefrontDependencies,
  context: CallContext,
): Promise<Result<ScheduleRunReport, never>> {
  const report = { published: 0, returned: 0, skipped: 0, failed: 0 };
  if (deps.schedules === undefined || context.actor.kind !== 'system') return ok(report);
  const schedules = deps.schedules;
  const now = deps.clock.now();
  const due = await deps.unitOfWork.run<
    { readonly publishes: readonly ScheduleRecord[]; readonly returns: readonly ScheduleRecord[] },
    never
  >(
    context.market,
    async () =>
      ok({
        publishes: await schedules.duePublishes(context.market, now, BATCH),
        returns: await schedules.dueReturns(context.market, now, BATCH),
      }),
    { readOnly: true },
  );
  if (!due.ok) return ok(report);
  for (const schedule of due.value.publishes) {
    const outcome = await publishStep(deps, context, schedule, now);
    report[outcome] += 1;
  }
  for (const schedule of due.value.returns) {
    const outcome = await returnStep(deps, context, schedule, now);
    report[outcome === 'published' ? 'returned' : outcome] += 1;
  }
  return ok(report);
}

type StepOutcome = 'published' | 'skipped' | 'failed';

/** A refusal of a worker step: rolls the step's unit back, then is recorded on the schedule. */
interface StepRefusal {
  readonly code: string;
}

/** The refusal code kept on the schedule: a code, never text (CHECK). */
const codeOf = (code: string): string => (/^[a-z][a-z0-9.-]{0,79}$/u.test(code) ? code : 'refused');

/**
 * Locks the page, then the schedule, and answers the schedule if it is still in `state` and due;
 * null when a cancel, a second run or another step got there first.
 */
async function lockDue(
  deps: StorefrontDependencies,
  context: CallContext,
  schedule: ScheduleRecord,
  state: 'scheduled' | 'live',
  now: Temporal.Instant,
): Promise<ScheduleRecord | null> {
  await deps.pages.lockPage(context.market, schedule.pageId);
  const row = await deps.schedules!.lock(context.market, schedule.id);
  if (row === null || row.state !== state) return null;
  const dueAt = state === 'scheduled' ? row.publishAt : row.revertAt;
  if (dueAt === null || Temporal.Instant.compare(dueAt, now) > 0) return null;
  return row;
}

async function alert(
  deps: StorefrontDependencies,
  context: CallContext,
  schedule: ScheduleRecord,
  kind: ScheduleAlert,
  at: Temporal.Instant,
): Promise<void> {
  await deps.outbox.append(context, [
    StorefrontPageScheduleAlertEvent.record({
      aggregateId: schedule.pageId,
      aggregateVersion: schedule.sourceVersionNo,
      occurredAt: at,
      payload: { scheduleId: schedule.id, alert: kind },
    }),
  ]);
}

async function ran(
  deps: StorefrontDependencies,
  context: CallContext,
  schedule: ScheduleRecord,
  step: 'publish' | 'return',
  outcome: ScheduleOutcome,
  late: boolean,
): Promise<void> {
  await deps.audit.record(
    context,
    StorefrontPageScheduleRan.entry(schedule.pageId, { after: { step, outcome, late } }),
  );
}

/** The publish of one due schedule; the showcases' claim checks run before its unit. */
async function publishStep(
  deps: StorefrontDependencies,
  context: CallContext,
  schedule: ScheduleRecord,
  now: Temporal.Instant,
): Promise<StepOutcome> {
  const late = isLate(schedule.publishAt, now);
  // The worker came back after the return time: buyers never see it (design v5, section 8).
  if (schedule.revertAt !== null && Temporal.Instant.compare(now, schedule.revertAt) >= 0) {
    const closed = await deps.unitOfWork.run<boolean, never>(context.market, async () => {
      const row = await lockDue(deps, context, schedule, 'scheduled', now);
      if (row === null) return ok(false);
      await deps.schedules!.update(
        context.market,
        row.id,
        { state: 'failed', outcome: 'return-time-passed', finishedAt: now },
        { at: now, by: null },
      );
      await ran(deps, context, row, 'publish', 'return-time-passed', late);
      await alert(deps, context, row, 'return-time-passed', now);
      return ok(true);
    });
    return closed.ok && closed.value ? 'failed' : 'skipped';
  }
  const prepared: PreparedShowcasePublish[] = [];
  for (const one of schedule.showcases) {
    const done = await prepareShowcasePublish(deps, context, one.id as Id<'StorefrontShowcase'>, {
      versionId: one.versionId as Id<'StorefrontShowcaseVersion'>,
      updatedAt: one.updatedAt,
    });
    if (!done.ok) return failStep(deps, context, schedule, 'scheduled', done.error.code, now);
    prepared.push(done.value);
  }
  // Published as the admin who scheduled it (`published_by`); the audit's actor is the system.
  const stamp: Stamp = { at: now, by: schedule.createdBy };
  const result = await deps.unitOfWork.run<boolean, StepRefusal>(context.market, async () => {
    const row = await lockDue(deps, context, schedule, 'scheduled', now);
    if (row === null) return ok(false);
    const published = await publishPageInUnit(deps, context, {
      ref: { kind: 'id', id: row.pageId },
      frozen: {
        placements: row.placements,
        layout: row.layout,
        layoutRevision: row.layoutRevision,
        settings: row.settings,
        source: { versionId: row.sourceVersionId, updatedAt: row.sourceUpdatedAt },
        frozenAt: row.createdAt,
      },
      stamp,
      navigation: false,
    });
    if (!published.ok) return err({ code: published.error.code });
    const onPage = new Set(showcaseRefs(published.value.placements).map((one) => one.showcaseId));
    // Locked in id order, as the publish dialog's combined publish does (Hassan, PR 2098).
    const byId = [...prepared].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const one of byId) {
      if (!onPage.has(one.id)) return err({ code: 'storefront.showcase-not-found' });
      const done = await publishPreparedShowcase(deps, context, one, stamp);
      if (!done.ok) return err({ code: done.error.code });
    }
    await deps.schedules!.update(
      context.market,
      row.id,
      {
        ...(row.revertAt === null
          ? { state: 'done', outcome: 'published', finishedAt: now }
          : { state: 'live' }),
        publishedVersionId: published.value.versionId,
        previousVersionId: published.value.previous?.id ?? null,
        previousSettings: published.value.previousSettings,
        ranAt: now,
      },
      { at: now, by: null },
    );
    await ran(deps, context, row, 'publish', 'published', late);
    if (late) await alert(deps, context, row, 'late', now);
    return ok(true);
  });
  if (!result.ok) return failStep(deps, context, schedule, 'scheduled', result.error.code, now);
  return result.value ? 'published' : 'skipped';
}

/** The automatic return of one live schedule. */
async function returnStep(
  deps: StorefrontDependencies,
  context: CallContext,
  schedule: ScheduleRecord,
  now: Temporal.Instant,
): Promise<StepOutcome> {
  const late = schedule.revertAt !== null && isLate(schedule.revertAt, now);
  const stamp: Stamp = { at: now, by: schedule.createdBy };
  const result = await deps.unitOfWork.run<StepOutcome, StepRefusal>(context.market, async () => {
    const row = await lockDue(deps, context, schedule, 'live', now);
    if (row === null) return ok('skipped' as const);
    const live = await deps.pages.findPublished(context.market, row.pageId);
    // Someone published in between: their version stays, and the admins are told.
    if (live === null || live.id !== row.publishedVersionId) {
      await deps.schedules!.update(
        context.market,
        row.id,
        { state: 'done', outcome: 'revert-skipped', finishedAt: now },
        { at: now, by: null },
      );
      await ran(deps, context, row, 'return', 'revert-skipped', late);
      await alert(deps, context, row, 'revert-skipped', now);
      return ok('skipped' as const);
    }
    const previous =
      row.previousVersionId === null
        ? null
        : await deps.pages.findVersion(context.market, row.pageId, row.previousVersionId);
    if (previous === null) return err({ code: 'storefront.version-not-found' });
    // The version live before goes back up as a new version, with the page's settings of then.
    const published = await publishPageInUnit(deps, context, {
      ref: { kind: 'id', id: row.pageId },
      frozen: {
        placements: previous.placements,
        layout: previous.layout,
        layoutRevision: previous.layoutRevision,
        settings: row.previousSettings,
        source: null,
        ...(previous.publishedAt === null ? {} : { frozenAt: previous.publishedAt }),
      },
      stamp,
      navigation: false,
    });
    if (!published.ok) return err({ code: published.error.code });
    await deps.schedules!.update(
      context.market,
      row.id,
      { state: 'done', outcome: 'reverted', finishedAt: now },
      { at: now, by: null },
    );
    await ran(deps, context, row, 'return', 'reverted', late);
    return ok('published' as const);
  });
  if (!result.ok) return failStep(deps, context, schedule, 'live', result.error.code, now);
  return result.value;
}

/** Records a refused step on the schedule (its own unit, after the step's was rolled back). */
async function failStep(
  deps: StorefrontDependencies,
  context: CallContext,
  schedule: ScheduleRecord,
  state: 'scheduled' | 'live',
  code: string,
  now: Temporal.Instant,
): Promise<StepOutcome> {
  const step = state === 'scheduled' ? 'publish' : 'return';
  const recorded = await deps.unitOfWork.run<boolean, never>(context.market, async () => {
    const row = await lockDue(deps, context, schedule, state, now);
    if (row === null) return ok(false);
    await deps.schedules!.update(
      context.market,
      row.id,
      { state: 'failed', outcome: 'refused', outcomeCode: codeOf(code), finishedAt: now },
      { at: now, by: null },
    );
    await ran(
      deps,
      context,
      row,
      step,
      'refused',
      isLate(state === 'scheduled' ? row.publishAt : row.revertAt!, now),
    );
    await alert(
      deps,
      context,
      row,
      state === 'scheduled' ? 'publish-failed' : 'revert-failed',
      now,
    );
    return ok(true);
  });
  return recorded.ok && recorded.value ? 'failed' : 'skipped';
}
