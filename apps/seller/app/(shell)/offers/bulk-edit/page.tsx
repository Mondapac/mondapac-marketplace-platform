import { getTranslations } from 'next-intl/server';
import { catalogStateFor } from '../../../../src/catalog/catalog-states.tsx';
import { BulkEditPage } from '../../../../src/assistant/bulk-edit-page.tsx';
import { PRICE_LIST_PERMISSION } from '../../../../src/assistant/price-list-logic.ts';
import { catalogGate } from '../../../../src/server/catalog-page.ts';
import { SellerShell } from '../../../../src/server/seller-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('bulk-edit.title') };
}

/** A change set id as the API writes it: letters, digits and dashes only. */
const SET_ID = /^[A-Za-z0-9-]{1,64}$/;

/**
 * The review page of a bulk edit (seller assistant phase 2): the assistant's suggested prices or
 * stock, opened from its panel with `?changeSet=`. The API checks the set's owner, the permission,
 * the plan and the switches on every call; this gate only spares a refused page. Nothing here
 * changes an Offer until the seller saves.
 */
export default async function BulkEdit({
  searchParams,
}: {
  searchParams: Promise<{ changeSet?: string | string[] }>;
}) {
  const { changeSet } = await searchParams;
  const t = await getTranslations();
  const title = t('bulk-edit.title');
  const gate = await catalogGate(PRICE_LIST_PERMISSION);
  if (gate.kind !== 'ok') return catalogStateFor(gate, 's_offers', title);
  const id = typeof changeSet === 'string' && SET_ID.test(changeSet) ? changeSet : null;
  return (
    <SellerShell session={gate.session} activeId="s_offers" title={title}>
      {id === null ? (
        <p className="text-fg-muted">{t('bulk-edit.no-set')}</p>
      ) : (
        <BulkEditPage changeSetId={id} csrfToken={gate.session.csrfToken} />
      )}
    </SellerShell>
  );
}
