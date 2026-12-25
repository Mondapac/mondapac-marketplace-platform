import { LoadError, PageHeader } from '@mondapac/ui';
import { headers } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../src/server/bff.ts';
import { panelConfig } from '../../../src/server/config.ts';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';
import { localZone } from '../../../src/shared/format.ts';
import { parseQueueTab } from '../../../src/catalog/review-queue-params.ts';
import { ruleNameGates } from '../../../src/promotions/rule-name-gates.ts';
import { ReviewQueueView } from '../../../src/catalog/review-queue-view.tsx';
import { VIEW_PERMISSION } from '../../../src/catalog/types.ts';
import { SELLERS_VIEW } from '../../../src/promotions-settings/types.ts';
import { REVIEWS_COUNT_PATH } from '../../../src/promotions/review/types.ts';
import { PROMOTIONS_MANAGE } from '../../../src/promotions/types.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('catalog.queue.title') };
}

type SearchParams = Readonly<Record<string, string | readonly string[] | undefined>>;

/**
 * The review queue (panels IA 3.1, product version review design 1; super list phase 2, lists 13
 * and 14): a tab for pending product revisions and one for Offers waiting for their first
 * publication, each a super list read by the browser through the panel's own routes; and one for
 * the promotions sellers made (marketing plan PR 0.5), for who manages promotions, in a Market
 * where promotions are on.
 */
export default async function ReviewQueuePage({
  searchParams,
}: {
  readonly searchParams: Promise<SearchParams>;
}) {
  const asked = parseQueueTab(await searchParams);
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('catalog.queue.title');
  const shell = (body: React.ReactNode) => (
    <AdminShell session={gate.session} activeId="review-queue" title={title}>
      <PageHeader title={title} className="mb-4" />
      {body}
    </AdminShell>
  );
  const { permissionKeys } = gate.session;
  const products = permissionKeys.includes(VIEW_PERMISSION);
  // The count tells whether promotions are on: the route does not exist while they are off. One
  // that cannot be read now still shows the tab, without a number.
  const count = permissionKeys.includes(PROMOTIONS_MANAGE)
    ? await serverGet<{ readonly open: number }>(REVIEWS_COUNT_PATH)
    : null;
  const promotions =
    count === null || count.kind === 'not-found' || count.kind === 'forbidden'
      ? null
      : { open: count.kind === 'ok' ? count.body.open : null };
  if (!products && promotions === null) {
    return shell(
      <>
        <p className="text-fg-muted">{t('catalog.queue.no-access')}</p>
        <p className="mt-4">
          <a className="font-medium text-link underline" href="/">
            {t('catalog.review.back-home')}
          </a>
        </p>
      </>,
    );
  }
  // List paging (settings): page numbers only when the Market says so; unreadable means Previous and next.
  const mode = await serverGet<{ readonly listPaging: string }>('settings/admin/list-paging');
  const paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  const tab =
    asked === 'promotion' && promotions === null
      ? 'revision'
      : asked !== 'promotion' && !products
        ? 'promotion'
        : asked;
  return shell(
    <ReviewQueueView
      tab={tab}
      paging={paging}
      accountId={gate.session.accountId}
      marketId={marketId}
      csrfToken={gate.session.csrfToken}
      zone={localZone(gate.session.timezone, gate.session.marketTimezone)}
      products={products}
      promotions={promotions}
      canOpenSellers={permissionKeys.includes(SELLERS_VIEW)}
      ruleNames={ruleNameGates(permissionKeys)}
    />,
  );
}
