import { EmptyState, LinkButton } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { DiscountFormPage } from '../../../../../src/discounts/form/discount-form-page.tsx';
import { canEdit, formOf, zoneOf } from '../../../../../src/discounts/form/discount-form.ts';
import {
  DISCOUNTS_MANAGE,
  OFFERS_VIEW,
  discountHref,
  isForGroups,
  typeOfTerms,
} from '../../../../../src/discounts/types.ts';
import { catalogGate } from '../../../../../src/server/catalog-page.ts';
import { discountsPage } from '../../../../../src/server/discounts-page.tsx';

export async function generateMetadata() {
  const t = await getTranslations('discounts');
  return { title: t('form.title-edit') };
}

/** Edits one of the seller's own discounts; its type and code stay as they were created. */
export default async function EditDiscountPage({
  params,
}: {
  readonly params: Promise<{ readonly discountId: string }>;
}) {
  const { discountId } = await params;
  const t = await getTranslations('discounts');
  const gate = await catalogGate(DISCOUNTS_MANAGE);
  return discountsPage(
    gate,
    ({ session, zone: ownZone, options, discount, marketId }) => {
      if (discount === null) return null;
      const forGroups = isForGroups(discount);
      if (forGroups || !canEdit({ type: typeOfTerms(discount), status: discount.displayStatus })) {
        return (
          <EmptyState
            size="page"
            icon="tag"
            title={t('form.cannot-edit')}
            body={t(forGroups ? 'detail.groups' : 'form.cannot-edit-body')}
            action={<LinkButton href={discountHref(discount.id)}>{t('form.back-one')}</LinkButton>}
          />
        );
      }
      const zone = zoneOf(options, ownZone, discount);
      return (
        <DiscountFormPage
          // After a reload of the page's data the form starts from what is stored now.
          key={discount.updatedAt}
          initial={formOf(discount, zone)}
          saved={discount}
          options={options}
          zone={zone}
          canReadProducts={session.permissionKeys.includes(OFFERS_VIEW)}
          marketId={marketId}
          csrfToken={session.csrfToken}
        />
      );
    },
    discountId,
  );
}
