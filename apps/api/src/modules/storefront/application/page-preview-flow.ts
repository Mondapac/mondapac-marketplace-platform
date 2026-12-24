import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type {
  LiveShowcase,
  PagePreviewPage,
  PagePreviewRead,
  PagePreviewShowcaseNote,
  PagePreviewSliderNote,
} from '../contracts/storefront.facade';
import { StorefrontPagePreviewStarted } from '../domain/audit';
import {
  PAGE_PREVIEW_LIFETIME_SECONDS,
  PAGE_PREVIEW_SITE_PATH,
  PAGE_PREVIEW_VERSIONS,
  previewablePage,
  type PagePreviewVersion,
} from '../domain/page-preview';
import { parseStoredSettings } from '../domain/page-settings';
import { readContent, servedLayout } from '../domain/layout';
import { previewPrograms } from './page-programs';
import { servedSlots, type ServedSlot } from '../domain/placements';
import { MAX_SHOWCASES_PER_PAGE, readConfig, showcaseStatusOf } from '../domain/showcases';
import { isLegalPage, NAVIGATION_KEY, templateOf } from '../domain/templates';
import { liveOf } from './live-showcases-flow';
import { withLibraryPaths } from './module-images';
import { adminOf, pageRefOf } from './page-flow';
import type { PageRecord, VersionRecord } from './ports/page.repository';
import type {
  PagePreviewRecord,
  PagePreviewRepository,
  PagePreviewSite,
  PagePreviewSlider,
  PagePreviewStaffCheck,
  PagePreviewTokens,
} from './ports/page-preview.repository';
import { drawPageSliders, readPageSliders, type PageSliders } from './slider/page-sliders';
import type { StorefrontDependencies } from './storefront-dependencies';

// The page preview (page editor design v5 section 6, build PR 1.1). Two steps, each its own use
// case:
//   1. start (admin, `storefront.page.read`): a one-time token bound to the admin's account and
//      session, the Market, the page and one version (its draft, its published version, or, by
//      its id, a published or earlier one: PR 4.2), valid 15 minutes; only its hash is stored; an audit row (no token). The answer is the buyer-site
//      address that carries it, for the admin's Preview window.
//   2. redeem (the buyer site's server, anonymous): the token is spent in one UPDATE, whatever
//      follows; then the admin must still hold a live session and the permission; then the
//      version is answered in the public page shape, with the page's showcases (live ones as
//      buyers see them, never-published drafts from their draft).
// A preview shows one version and grants nothing else. No token is logged or audited.

const logger = new Logger('PagePreviewFlow');

export interface PagePreviewDependencies extends StorefrontDependencies {
  readonly previews: PagePreviewRepository;
  readonly previewTokens: PagePreviewTokens;
  readonly previewSite: PagePreviewSite;
  readonly previewStaff: PagePreviewStaffCheck;
  /** The holder check of a link made in a slider's editor. */
  readonly sliderPreviewStaff: PagePreviewStaffCheck;
}

export type StartPagePreviewFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  | { readonly code: 'storefront.page-not-found' }
  /** The page has no such version (no draft, or never published), or the site cannot draw it. */
  | { readonly code: 'storefront.preview-not-available' }
  /** The Market lists no buyer-site origin. */
  | { readonly code: 'storefront.preview-unavailable' };

export interface StartedPagePreview {
  /** The buyer-site address that carries the token; given to the admin's browser once. */
  readonly url: string;
  readonly expiresAt: Temporal.Instant;
  readonly version: PagePreviewVersion | 'earlier';
  readonly versionNo: number;
}

/** The buyer-site address that carries a preview token. */
export function pagePreviewUrl(origin: string, token: string): string {
  const url = new URL(PAGE_PREVIEW_SITE_PATH, origin);
  url.searchParams.set('token', token);
  return url.href;
}

const INVALID = Object.freeze({ code: 'storefront.preview-invalid' } as const);
type Invalid = typeof INVALID;

function log(context: CallContext, action: string, outcome: string): void {
  // Codes only: never a token.
  logger.log({
    msg: `storefront.page-preview-${action}`,
    outcome,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

const versionOf = (value: unknown): PagePreviewVersion | null =>
  typeof value === 'string' && (PAGE_PREVIEW_VERSIONS as readonly string[]).includes(value)
    ? (value as PagePreviewVersion)
    : null;

export async function startPagePreview(
  deps: PagePreviewDependencies,
  context: CallContext,
  input: { readonly page: unknown; readonly body: unknown },
): Promise<Result<StartedPagePreview, StartPagePreviewFailure>> {
  const admin = adminOf(context);
  const actor = context.actor;
  if (admin === null || actor.kind !== 'authenticated') return err({ code: 'access.denied' });
  const body = input?.body as { version?: unknown; versionId?: unknown } | null | undefined;
  // Exactly one of `version` (draft or published) and `versionId` (a published or earlier one).
  const byId = body?.versionId !== undefined;
  const version = byId ? null : versionOf(body?.version);
  const parsedId =
    byId && body?.version === undefined && typeof body?.versionId === 'string'
      ? parseId<'StorefrontPageVersion'>(body.versionId)
      : null;
  const versionId = parsedId !== null && parsedId.ok ? parsedId.value : null;
  if (byId ? versionId === null : version === null) {
    return err({
      code: 'validation.failed',
      fields: [{ path: byId ? 'versionId' : 'version', code: 'value' }],
    });
  }
  const ref = pageRefOf(input?.page);
  if (ref === null || (ref.kind === 'system' && ref.key === NAVIGATION_KEY)) {
    return err({ code: 'storefront.page-not-found' });
  }
  const origin = deps.previewSite.originOf(context.market);
  if (origin === null) {
    log(context, 'start', 'unavailable');
    return err({ code: 'storefront.preview-unavailable' });
  }
  const now = deps.clock.now();
  const minted = deps.previewTokens.mint();
  const result = await deps.unitOfWork.run<StartedPagePreview, StartPagePreviewFailure>(
    context.market,
    async () => {
      // A landing page is locked like for a change: the link names its version, and a delete of a
      // never-published page (it takes the same lock) must see the link or leave no page to link.
      const page =
        ref.kind === 'id'
          ? await deps.pages.lockPage(context.market, ref.id)
          : await deps.pages.findSystemPage(context.market, ref.key);
      // A system page with no row yet has only its template's defaults: nothing to preview.
      if (page === null) {
        return ref.kind === 'id'
          ? err({ code: 'storefront.page-not-found' } as const)
          : err({ code: 'storefront.preview-not-available' } as const);
      }
      if (page.systemKey === NAVIGATION_KEY) return err({ code: 'storefront.page-not-found' });
      if (!previewablePage(page)) return err({ code: 'storefront.preview-not-available' });
      const shown =
        versionId !== null
          ? await deps.pages.findVersion(context.market, page.id, versionId)
          : version === 'draft'
            ? await deps.pages.findDraft(context.market, page.id)
            : await deps.pages.findPublished(context.market, page.id);
      if (shown === null) return err({ code: 'storefront.preview-not-available' });
      // By id only what buyers saw once: the published version or an earlier one, never a draft
      // (the page's own Preview shows that) or a discarded one.
      if (versionId !== null && shown.state !== 'published' && shown.state !== 'retired') {
        return err({ code: 'storefront.preview-not-available' });
      }
      const kind: PagePreviewVersion | 'earlier' =
        versionId === null
          ? (version as PagePreviewVersion)
          : shown.state === 'retired'
            ? 'earlier'
            : 'published';
      const record: PagePreviewRecord = {
        id: deps.ids.next<'StorefrontPagePreview'>(),
        pageId: page.id,
        versionId: shown.id,
        slider: null,
        adminAccountId: admin.accountId,
        adminSessionId: actor.sessionId,
        createdAt: now,
        expiresAt: now.add({ seconds: PAGE_PREVIEW_LIFETIME_SECONDS }),
        redeemedAt: null,
      };
      await deps.previews.add(context.market, record, minted.hash);
      await deps.audit.record(
        context,
        StorefrontPagePreviewStarted.entry(page.id, {
          after: {
            version: kind,
            versionNo: shown.versionNo,
            lifetimeSeconds: PAGE_PREVIEW_LIFETIME_SECONDS,
          },
        }),
      );
      return ok({
        url: pagePreviewUrl(origin, minted.token),
        expiresAt: record.expiresAt,
        version: kind,
        versionNo: shown.versionNo,
      });
    },
  );
  log(context, 'start', result.ok ? 'started' : result.error.code);
  return result;
}

/** The previewed version as the public answer shapes a page: the draft's own settings applied. */
function pageViewOf(
  page: PageRecord,
  version: VersionRecord,
): Omit<PagePreviewPage, 'sliders' | 'programs'> {
  const template = templateOf(page.templateKey);
  const pending = version.state === 'draft' ? parseStoredSettings(version.settings, page) : null;
  const title = pending?.title ?? page.title;
  // The same reading as the public page (sections and columns of PR 2.1 included).
  const content = readContent(template, version, isLegalPage(page));
  return {
    kind: page.kind,
    key: page.systemKey,
    slug: pending?.kind === 'dynamic' ? pending.slug : page.slug,
    templateKey: page.templateKey,
    title: page.kind === 'system' ? null : title,
    seo: pending?.seo ?? page.seo,
    linked: pending?.kind === 'dynamic' ? pending.linked : page.linked,
    versionNo: version.versionNo,
    publishedAt: version.publishedAt,
    slots: servedSlots(template, content.placements, content.shown),
    layout: content.layout === null ? null : servedLayout(content.layout, content.placements),
  };
}

/** The showcase ids of the page's switched-on showcase modules, in page order, at most 8. */
function showcaseIdsOf(slots: readonly ServedSlot[]): Id<'StorefrontShowcase'>[] {
  const ids: Id<'StorefrontShowcase'>[] = [];
  for (const slot of slots) {
    for (const entry of slot.modules) {
      if (entry.module !== 'showcase') continue;
      const raw = (entry.config as { readonly showcaseId?: unknown }).showcaseId;
      const parsed = typeof raw === 'string' ? parseId<'StorefrontShowcase'>(raw) : null;
      if (parsed !== null && parsed.ok && !ids.includes(parsed.value)) ids.push(parsed.value);
    }
  }
  return ids.slice(0, MAX_SHOWCASES_PER_PAGE);
}

/** The showcases to draw and the notes, inside the read unit. */
async function showcasesOf(
  deps: PagePreviewDependencies,
  context: CallContext,
  ids: readonly Id<'StorefrontShowcase'>[],
  now: Temporal.Instant,
): Promise<{ showcases: LiveShowcase[]; notes: PagePreviewShowcaseNote[] }> {
  if (ids.length === 0) return { showcases: [], notes: [] };
  const records = await deps.showcases.findShowcases(context.market, ids);
  const live = await liveOf(deps, context, records, now);
  const liveById = new Map(live.map((showcase) => [showcase.id, showcase] as const));
  // A never-published draft is drawn from its draft version.
  const drafts = records.filter(
    (record) => record.state === 'draft' && record.draftVersionId !== null,
  );
  const versions = await deps.showcases.versionsByIds(
    context.market,
    drafts.map((record) => record.draftVersionId as Id<'StorefrontShowcaseVersion'>),
  );
  const versionById = new Map(versions.map((version) => [version.id, version] as const));
  const recordById = new Map(records.map((record) => [record.id, record] as const));
  const showcases: LiveShowcase[] = [];
  const notes: PagePreviewShowcaseNote[] = [];
  for (const id of ids) {
    const shownLive = liveById.get(id);
    if (shownLive !== undefined) {
      showcases.push(shownLive);
      continue;
    }
    const record = recordById.get(id);
    // Unknown or another Market's: nothing to say, as on the buyer site.
    if (record === undefined) continue;
    const status = showcaseStatusOf(record, now);
    if (record.state === 'draft') {
      const version =
        record.draftVersionId === null ? undefined : versionById.get(record.draftVersionId);
      const config =
        version === undefined || version.showcaseId !== record.id
          ? null
          : readConfig(record.content, version.config);
      if (version !== undefined && config !== null) {
        showcases.push({
          id: record.id,
          content: record.content,
          versionId: version.id,
          stateCounter: record.stateCounter,
          endsAt: record.endsAt,
          config,
          items: version.items,
          translated: null,
        });
        notes.push({ id: record.id, name: record.internalName, status: 'draft', shown: true });
        continue;
      }
    }
    // A live showcase between its weekly slots is `live` for the admin but not drawn now.
    notes.push({
      id: record.id,
      name: record.internalName,
      status: status === 'live' ? 'scheduled' : status,
      shown: false,
    });
  }
  return { showcases, notes };
}

/**
 * The page's sliders buyers do not see now, or not as drawn: `shown` are the ids the preview
 * draws, `chosen` the slider whose editor opened it.
 */
const sliderNotesOf = (
  read: PageSliders,
  shown: ReadonlySet<string>,
  chosen: PagePreviewSlider | null,
): PagePreviewSliderNote[] =>
  read.placed.flatMap((slider): PagePreviewSliderNote[] => {
    const { id, name } = slider;
    if (id === chosen?.id) {
      if (!shown.has(id)) return [{ id, name, status: 'nothing', shown: false }];
      if (slider.pausedAt !== null) return [{ id, name, status: 'paused', shown: true }];
      if (slider.publishedVersion === null) return [{ id, name, status: 'draft', shown: true }];
      return slider.publishedVersion === chosen.version
        ? []
        : [{ id, name, status: 'changes', shown: true }];
    }
    if (slider.pausedAt !== null) return [{ id, name, status: 'paused', shown: false }];
    if (slider.publishedVersion === null) {
      return [{ id, name, status: 'draft', shown: shown.has(id) }];
    }
    return shown.has(id) ? [] : [{ id, name, status: 'empty', shown: false }];
  });

export async function redeemPagePreview(
  deps: PagePreviewDependencies,
  context: CallContext,
  input: { readonly token?: unknown },
): Promise<Result<PagePreviewRead, Invalid>> {
  const tokenHash = deps.previewTokens.hashOf(input?.token);
  if (tokenHash === null) {
    log(context, 'redeem', 'malformed');
    return err(INVALID);
  }
  const now = deps.clock.now();
  // Spent first, in its own unit: a failure after this point never makes the link usable again.
  const spent = await deps.unitOfWork.run<PagePreviewRecord | null, never>(
    context.market,
    async () => ok(await deps.previews.redeem(context.market, tokenHash, now)),
  );
  const link = spent.ok ? spent.value : null;
  if (link === null) {
    log(context, 'redeem', 'invalid');
    return err(INVALID);
  }
  // Outside any unit of ours: identity reads in a read-only unit of its own.
  const staff = link.slider === null ? deps.previewStaff : deps.sliderPreviewStaff;
  const holds = await staff
    .stillHolds(context, { accountId: link.adminAccountId, sessionId: link.adminSessionId })
    .catch(() => false);
  if (!holds) {
    log(context, 'redeem', 'holder-lost');
    return err(INVALID);
  }
  const read = await deps.unitOfWork.run<
    | (Omit<PagePreviewRead, 'page' | 'sliderNotes'> & {
        readonly page: Omit<PagePreviewPage, 'sliders' | 'programs'>;
        readonly sliders: PageSliders;
      })
    | null,
    never
  >(
    context.market,
    async () => {
      const page = await deps.pages.findPage(context.market, link.pageId);
      if (page === null || !previewablePage(page)) return ok(null);
      const version = await deps.pages.findVersion(context.market, page.id, link.versionId);
      // A link made for an earlier version keeps showing it; a discarded version never shows.
      if (version === null || version.state === 'discarded') return ok(null);
      const drawn = pageViewOf(page, version);
      // The pictures a module took from the slide library get their paths, as on the public page.
      const view = { ...drawn, slots: await withLibraryPaths(deps, context, drawn.slots) };
      const sliders = await readPageSliders(deps, context, drawn.slots, true, link.slider);
      // The slider was archived or taken off this page draft since: the link shows nothing.
      if (link.slider !== null && !sliders.placed.some(({ id }) => id === link.slider?.id)) {
        return ok(null);
      }
      const { showcases, notes } = await showcasesOf(deps, context, showcaseIdsOf(view.slots), now);
      return ok({
        version:
          version.state === 'draft'
            ? 'draft'
            : version.state === 'retired'
              ? 'earlier'
              : 'published',
        page: view,
        showcases,
        notes,
        sliders,
      } as const);
    },
    { readOnly: true },
  );
  const value = read.ok ? read.value : null;
  // The version is gone from what it was (published since, or replaced): the link shows nothing.
  if (value === null) {
    log(context, 'redeem', 'version-gone');
    return err(INVALID);
  }
  // After the unit: catalog and sellers are asked about the links (units do not nest).
  const { sliders: placed, page, ...rest } = value;
  const holder = { accountId: link.adminAccountId, sessionId: link.adminSessionId };
  const [sliders, programs] = await Promise.all([
    drawPageSliders(deps, context, placed, null),
    previewPrograms(deps, context, holder, page.slots),
  ]);
  log(context, 'redeem', 'redeemed');
  return ok({
    ...rest,
    page: { ...page, sliders, programs },
    sliderNotes: sliderNotesOf(placed, new Set(sliders.map((slider) => slider.id)), link.slider),
  });
}
