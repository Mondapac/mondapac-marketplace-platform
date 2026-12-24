import { PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { DiscountsView } from '../../../src/discounts/discounts-view.tsx';
import { NewDiscount } from '../../../src/discounts/form/new-discount.tsx';
import { DISCOUNTS_MANAGE } from '../../../src/discounts/types.ts';
import { catalogGate } from '../../../src/server/catalog-page.ts';
import { discountsPage } from '../../../src/server/discounts-page.tsx';
import { serverGet } from '../../../src/server/server-fetch.ts';

export async function generateMetadata() {
  const t = await getTranslations('discounts');
  return { title: t('title') };
}

/** The seller's own discounts (a super list that follows the Market's "List paging" setting). */
export default async function DiscountsPage() {
  const t = await getTranslations('discounts');
  const gate = await catalogGate(DISCOUNTS_MANAGE);
  // A setting that cannot be read means Previous and next, which works for any number of rows.
  const mode =
    gate.kind === 'ok'
      ? await serverGet<{ readonly listPaging: string }>('settings/seller/list-paging')
      : null;
  return discountsPage(gate, ({ session, marketId }) => (
    <>
      <PageHeader title={t('title')} className="mb-4" actions={<NewDiscount />} />
      <DiscountsView
        csrfToken={session.csrfToken}
        paging={mode?.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next'}
        accountId={session.accountId}
        marketId={marketId}
        timeZone={session.timezone}
      />
    </>
  ));
}
