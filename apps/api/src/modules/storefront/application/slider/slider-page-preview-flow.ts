import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import { StorefrontSliderPagePreviewStarted } from '../../domain/audit';
import { PAGE_PREVIEW_LIFETIME_SECONDS, previewablePage } from '../../domain/page-preview';
import { adminOf } from '../page-flow';
import { pagePreviewUrl, type PagePreviewDependencies } from '../page-preview-flow';
import type { PageRecord } from '../ports/page.repository';
import type { SliderPagePlacement } from '../ports/slider.store';
import { sliderIdOf } from './slider-flow';

// Preview page of the slider editor (slider design v5, section 6): the buyer-site page that holds
// the slider, drawn with the slider's newest saved version, published or not. The link is a page
// preview link (page-preview-flow.ts: one use, 15 minutes, only its hash kept) that also names the
// slider version. The page is its published version when that shows the slider, else its draft.

const logger = new Logger('SliderPagePreviewFlow');

/** Placement rows read: a page has at most two (its draft and its published version). */
const MAX_ROWS = 200;

/** Why a page cannot be previewed with the slider; null: it can. */
export type SliderPageBlock =
  /** Every slider module that names it there is switched off. */
  | 'module-off'
  /** The site draws this page only inside its own list (a category, the search, ...). */
  | 'page-kind';

export interface SliderPage {
  readonly id: Id<'StorefrontPage'>;
  readonly kind: PageRecord['kind'];
  readonly key: string | null;
  readonly title: string;
  /** The page version a preview draws: `published` when that one shows the slider. */
  readonly version: 'published' | 'draft';
  readonly blocked: SliderPageBlock | null;
}

export type SliderPagesFailure =
  { readonly code: 'access.denied' } | { readonly code: 'storefront.slider-not-found' };

export type StartSliderPagePreviewFailure =
  | SliderPagesFailure
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  /** The page does not show the slider (any more), or the site cannot draw it alone. */
  | { readonly code: 'storefront.preview-not-available' }
  /** The Market lists no buyer-site origin. */
  | { readonly code: 'storefront.preview-unavailable' };

export interface StartedSliderPagePreview {
  /** The buyer-site address that carries the token; given to the admin's browser once. */
  readonly url: string;
  readonly expiresAt: Temporal.Instant;
  readonly pageVersion: 'published' | 'draft';
  /** The slider version the page is drawn with. */
  readonly version: number;
}

interface Placed {
  readonly page: PageRecord;
  /** The row a preview draws: switched on before off, then published before draft. */
  readonly row: SliderPagePlacement;
}

/** The pages that hold the slider, in the unit of the caller: those buyers see first, then by title. */
async function placedOn(
  deps: PagePreviewDependencies,
  market: MarketContext,
  id: Id<'StorefrontSlider'>,
): Promise<Placed[]> {
  const best = new Map<string, SliderPagePlacement>();
  // Published rows come first, so the first switched-on row of a page is the one to draw.
  for (const row of await deps.sliders.placementsOf(market, id, MAX_ROWS)) {
    const kept = best.get(row.pageId);
    if (kept === undefined || (!kept.enabled && row.enabled)) best.set(row.pageId, row);
  }
  if (best.size === 0) return [];
  const pages = await deps.pages.pagesByIds(
    market,
    [...best.values()].map((row) => row.pageId),
  );
  const rank = ({ page, row }: Placed): number =>
    (blockOf(page, row) === null ? 0 : 4) +
    (row.versionState === 'published' ? 0 : 2) +
    (page.systemKey === 'home' ? 0 : 1);
  return pages
    .flatMap((page): Placed[] => {
      const row = best.get(page.id);
      return row === undefined || page.archivedAt !== null ? [] : [{ page, row }];
    })
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        a.page.title.localeCompare(b.page.title) ||
        (a.page.id < b.page.id ? -1 : 1),
    );
}

const blockOf = (page: PageRecord, row: SliderPagePlacement): SliderPageBlock | null =>
  !previewablePage(page) ? 'page-kind' : row.enabled ? null : 'module-off';

/** The pages that hold the slider, for the editor's Preview page. */
export async function listSliderPages(
  deps: PagePreviewDependencies,
  context: CallContext,
  idInput: unknown,
): Promise<Result<readonly SliderPage[], SliderPagesFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const id = sliderIdOf(idInput);
  if (id === null) return err({ code: 'storefront.slider-not-found' });
  const { market } = context;
  return deps.unitOfWork.run<readonly SliderPage[], SliderPagesFailure>(
    market,
    async () => {
      if ((await deps.sliders.find(market, id)) === null) {
        return err({ code: 'storefront.slider-not-found' });
      }
      const placed = await placedOn(deps, market, id);
      return ok(
        placed.map(({ page, row }) => ({
          id: page.id,
          kind: page.kind,
          key: page.systemKey,
          title: page.title,
          version: row.versionState,
          blocked: blockOf(page, row),
        })),
      );
    },
    { readOnly: true },
  );
}

/** A one-time link that shows one of those pages with the slider's newest saved version. */
export async function startSliderPagePreview(
  deps: PagePreviewDependencies,
  context: CallContext,
  input: { readonly id: unknown; readonly body: unknown },
): Promise<Result<StartedSliderPagePreview, StartSliderPagePreviewFailure>> {
  const admin = adminOf(context);
  const { actor, market } = context;
  if (admin === null || actor.kind !== 'authenticated') return err({ code: 'access.denied' });
  const id = sliderIdOf(input.id);
  if (id === null) return err({ code: 'storefront.slider-not-found' });
  const raw = (input.body as { pageId?: unknown } | null | undefined)?.pageId;
  const pageId = typeof raw === 'string' ? parseId<'StorefrontPage'>(raw) : null;
  if (pageId === null || !pageId.ok) {
    return err({ code: 'validation.failed', fields: [{ path: 'pageId', code: 'value' }] });
  }
  const origin = deps.previewSite.originOf(market);
  const result =
    origin === null
      ? err({ code: 'storefront.preview-unavailable' } as const)
      : await deps.unitOfWork.run<StartedSliderPagePreview, StartSliderPagePreviewFailure>(
          market,
          async () => {
            const slider = await deps.sliders.find(market, id);
            if (slider === null) return err({ code: 'storefront.slider-not-found' });
            // The page's row lock: a delete of the page cannot run between this read and the insert.
            if ((await deps.pages.lockPage(market, pageId.value)) === null) {
              return err({ code: 'storefront.preview-not-available' });
            }
            const shown = (await placedOn(deps, market, id)).find(
              ({ page }) => page.id === pageId.value,
            );
            if (shown === undefined || blockOf(shown.page, shown.row) !== null) {
              return err({ code: 'storefront.preview-not-available' });
            }
            const { page, row } = shown;
            const drawn = await deps.pages.findVersion(market, page.id, row.pageVersionId);
            if (drawn === null) return err({ code: 'storefront.preview-not-available' });
            const now = deps.clock.now();
            const expiresAt = now.add({ seconds: PAGE_PREVIEW_LIFETIME_SECONDS });
            const minted = deps.previewTokens.mint();
            await deps.previews.add(
              market,
              {
                id: deps.ids.next<'StorefrontPagePreview'>(),
                pageId: page.id,
                versionId: drawn.id,
                slider: { id, version: slider.version },
                adminAccountId: admin.accountId,
                adminSessionId: actor.sessionId,
                createdAt: now,
                expiresAt,
                redeemedAt: null,
              },
              minted.hash,
            );
            await deps.audit.record(
              context,
              StorefrontSliderPagePreviewStarted.entry(id, {
                after: {
                  pageId: page.id,
                  pageVersionNo: drawn.versionNo,
                  version: slider.version,
                  lifetimeSeconds: PAGE_PREVIEW_LIFETIME_SECONDS,
                },
              }),
            );
            return ok({
              url: pagePreviewUrl(origin, minted.token),
              expiresAt,
              pageVersion: row.versionState,
              version: slider.version,
            });
          },
        );
  // Codes only: never a token.
  logger.log({
    msg: 'storefront.slider-page-preview-start',
    outcome: result.ok ? 'started' : result.error.code,
    marketId: market.marketId,
    correlationId: context.correlationId,
  });
  return result;
}
