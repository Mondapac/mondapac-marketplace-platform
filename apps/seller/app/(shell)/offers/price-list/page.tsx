import { getTranslations } from 'next-intl/server';
import { catalogStateFor } from '../../../../src/catalog/catalog-states.tsx';
import { PriceListPage } from '../../../../src/assistant/price-list-page.tsx';
import { PRICE_LIST_PERMISSION } from '../../../../src/assistant/price-list-logic.ts';
import { catalogGate } from '../../../../src/server/catalog-page.ts';
import { SellerShell } from '../../../../src/server/seller-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('price-list.title') };
}

/**
 * The seller's price list page (seller assistant phase 1, PR 6): paste a table or pick a CSV or
 * XLSX file, and see how each row matched and, for the Offers already sold, what would change.
 * The API checks the permission, the plan and the switches on every call; this gate only spares a
 * refused page. Nothing here changes an Offer.
 */
export default async function PriceList() {
  const t = await getTranslations();
  const title = t('price-list.title');
  const gate = await catalogGate(PRICE_LIST_PERMISSION);
  if (gate.kind !== 'ok') return catalogStateFor(gate, 's_offers', title);
  return (
    <SellerShell session={gate.session} activeId="s_offers" title={title}>
      <PriceListPage csrfToken={gate.session.csrfToken} />
    </SellerShell>
  );
}
