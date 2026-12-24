import { getTranslations } from 'next-intl/server';
import { DiscountPage } from '../../../../src/discounts/discount-page.tsx';
import { DISCOUNTS_MANAGE, OFFERS_VIEW } from '../../../../src/discounts/types.ts';
import { catalogGate } from '../../../../src/server/catalog-page.ts';
import { discountsPage } from '../../../../src/server/discounts-page.tsx';

export async function generateMetadata() {
  const t = await getTranslations('discounts');
  return { title: t('detail.title') };
}

/** One of the seller's own discounts. */
export default async function DiscountDetailPage({
  params,
}: {
  readonly params: Promise<{ readonly discountId: string }>;
}) {
  const { discountId } = await params;
  const gate = await catalogGate(DISCOUNTS_MANAGE);
  return discountsPage(
    gate,
    ({ session, discount, marketId }) =>
      discount === null ? null : (
        <DiscountPage
          initial={discount}
          marketId={marketId}
          canReadProducts={session.permissionKeys.includes(OFFERS_VIEW)}
          csrfToken={session.csrfToken}
          timeZone={session.timezone}
        />
      ),
    discountId,
  );
}
