import { EmptyState, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { catalogStateFor } from '../../../src/catalog/catalog-states.tsx';
import { firstPagePath, viewFromAddress, type ListPaging } from '../../../src/reviews/query.ts';
import { SavedRepliesButton } from '../../../src/reviews/saved-replies.tsx';
import { ReviewsStats } from '../../../src/reviews/stats.tsx';
import { ReviewsList } from '../../../src/reviews/reviews-list.tsx';
import {
  REVIEWS_REPLY_PERMISSION,
  REVIEWS_VIEW_PERMISSION,
  type ReviewListPage,
  type ReviewStats,
} from '../../../src/reviews/types.ts';
import { panelHostFor } from '../../../src/server/bff.ts';
import { loadCatalogPage } from '../../../src/server/catalog-page.ts';
import { panelConfig } from '../../../src/server/config.ts';
import { SellerShell } from '../../../src/server/seller-shell.tsx';
import { readSellerZone } from '../../../src/server/seller-zone.ts';
import { serverGet } from '../../../src/server/server-fetch.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('reviews.title') };
}

/**
 * The Reviews page (a super list): the first page is read here (every review, newest first), and
 * the list follows the Market's "List paging" setting. A setting that cannot be read means
 * Previous and next, which works for any number of reviews.
 */
export default async function ReviewsPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  const view = viewFromAddress((await searchParams).view);
  const t = await getTranslations();
  const title = t('reviews.title');
  const mode = await serverGet<{ readonly listPaging: string }>('settings/seller/list-paging');
  const paging: ListPaging =
    mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const [page, stats] = await Promise.all([
    loadCatalogPage<ReviewListPage>(firstPagePath(paging, view), REVIEWS_VIEW_PERMISSION),
    serverGet<ReviewStats>('reviews/seller/stats'),
  ]);
  // Reviews are off until the admins switch them on: the API then answers "not found".
  if (page.kind === 'not-found') {
    return (
      <SellerShell session={page.session} activeId="s_reviews" title={title}>
        <EmptyState
          size="page"
          icon="star"
          title={t('reviews.off.title')}
          body={t('reviews.off.body')}
        />
      </SellerShell>
    );
  }
  const state = await catalogStateFor(page, 's_reviews', title);
  if (state !== null || page.kind !== 'ok') return state;
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  const { session } = page;
  return (
    <SellerShell session={session} activeId="s_reviews" title={title}>
      <PageHeader
        title={title}
        className="mb-4"
        actions={
          session.permissionKeys.includes(REVIEWS_REPLY_PERMISSION) ? (
            <SavedRepliesButton csrfToken={session.csrfToken} />
          ) : undefined
        }
      />
      {/* The numbers are a help, not the page: when they cannot be read the list still opens. */}
      {stats.kind === 'ok' ? <ReviewsStats stats={stats.body} /> : null}
      <ReviewsList
        initial={page.body}
        initialView={view}
        paging={paging}
        accountId={session.accountId}
        marketId={marketId}
        csrfToken={session.csrfToken}
        timeZone={session.timezone ?? (await readSellerZone())}
      />
    </SellerShell>
  );
}
