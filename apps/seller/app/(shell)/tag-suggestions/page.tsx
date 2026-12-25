import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { OwnTagSuggestionsList } from '../../../src/catalog/own-suggestion-lists.tsx';
import { catalogGate } from '../../../src/server/catalog-page.ts';
import { catalogStateFor } from '../../../src/catalog/catalog-states.tsx';
import { panelHostFor } from '../../../src/server/bff.ts';
import { panelConfig } from '../../../src/server/config.ts';
import { SellerShell } from '../../../src/server/seller-shell.tsx';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { readSellerZone } from '../../../src/server/seller-zone.ts';
import { EDIT_PERMISSION } from '../../../src/catalog/types.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('catalog.tagSuggestions.title') };
}

/**
 * The seller's tag suggestions: the list loads in the browser (it follows the address, which
 * keeps the status tab, search, sort and page). The page reads the Market's "List paging"
 * setting once; when that fails the list pages with Previous and next.
 */
export default async function TagSuggestionsPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const t = await getTranslations();
  const title = t('catalog.tagSuggestions.title');
  const gate = await catalogGate();
  if (gate.kind !== 'ok') return catalogStateFor(gate, 's_tag_suggestions', title);
  const { session } = gate;
  const listPaging = await serverGet<{ readonly listPaging: string }>(
    'settings/seller/list-paging',
  );
  const paging =
    listPaging.kind === 'ok' && listPaging.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  return (
    <SellerShell session={session} activeId="s_tag_suggestions" title={title}>
      <OwnTagSuggestionsList
        paging={paging}
        accountId={session.accountId}
        marketId={marketId}
        csrfToken={session.csrfToken}
        timeZone={session.timezone ?? (await readSellerZone())}
        canSuggest={session.permissionKeys.includes(EDIT_PERMISSION)}
        sent={query.sent === '1'}
      />
    </SellerShell>
  );
}
