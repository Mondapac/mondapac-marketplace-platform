import { EmptyState } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { DiscountFormPage } from '../../../../src/discounts/form/discount-form-page.tsx';
import {
  canDuplicate,
  duplicateOf,
  emptyForm,
  isFormType,
  zoneOf,
} from '../../../../src/discounts/form/discount-form.ts';
import { DISCOUNTS_MANAGE, OFFERS_VIEW, isForGroups } from '../../../../src/discounts/types.ts';
import { catalogGate } from '../../../../src/server/catalog-page.ts';
import { discountsPage } from '../../../../src/server/discounts-page.tsx';

export async function generateMetadata() {
  const t = await getTranslations('discounts');
  return { title: t('new.title') };
}

/** A new discount: `?type=` opens an empty form, `?from=` a copy of one of the seller's own. */
export default async function NewDiscountPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { type, from } = await searchParams;
  const source = typeof from === 'string' ? from : undefined;
  const t = await getTranslations('discounts');
  const gate = await catalogGate(DISCOUNTS_MANAGE);
  return discountsPage(
    gate,
    ({ session, zone: ownZone, options, discount, marketId }) => {
      const zone = zoneOf(options, ownZone, null);
      const now = new Date().toISOString();
      const forGroups = discount !== null && isForGroups(discount);
      if (discount !== null && (forGroups || !canDuplicate(discount))) {
        return (
          <EmptyState
            size="page"
            icon="tag"
            title={t('form.cannot-duplicate')}
            body={t(forGroups ? 'detail.groups' : 'detail.exclusive')}
          />
        );
      }
      if (discount === null && !isFormType(type)) notFound();
      if ((discount?.type ?? type) === 'GIFT_WITH_PURCHASE' && !options.gifts) {
        return (
          <EmptyState
            size="page"
            icon="tag"
            title={t('form.gift.off.title')}
            body={t('form.gift.off.body')}
          />
        );
      }
      return (
        <DiscountFormPage
          initial={
            discount !== null
              ? duplicateOf(discount, zone, now, t('form.copy-name', { name: discount.name }))
              : emptyForm(isFormType(type) ? type : notFound(), zone, now)
          }
          saved={null}
          options={options}
          zone={zone}
          canReadProducts={session.permissionKeys.includes(OFFERS_VIEW)}
          marketId={marketId}
          csrfToken={session.csrfToken}
        />
      );
    },
    source,
  );
}
