import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { VIEW_KEY } from '../../../src/customers/security-types.ts';
import { isUuid } from '../../../src/sales/search-route.ts';
import { CreditRequestsList } from '../../../src/wallet/credit-requests-list.tsx';
import { isView, type View } from '../../../src/wallet/list/credit-requests-list-types.ts';
import { panelHostFor } from '../../../src/server/bff.ts';
import { panelConfig } from '../../../src/server/config.ts';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { localZone } from '../../../src/shared/format.ts';
import type { CreditAsk } from '../../../src/wallet/give-credit-dialog.tsx';
import { CREDIT_ISSUE, CREDIT_VIEW, SETTINGS_VIEW } from '../../../src/wallet/types.ts';
import { WalletPage } from '../../../src/wallet/wallet-page.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('wallet.list.title') };
}

const one = (value: string | readonly string[] | undefined): string | undefined =>
  typeof value === 'string' ? value : undefined;

/** The older queue's links (`?status=pending|decided|granted`) open the view of that name. */
const OLD_STATUS_VIEWS: readonly View[] = ['pending', 'decided', 'granted'];

/** The dialog a link opens: `?customer=` names a customer account; nothing else fills the form. */
function askOf(customer: string | undefined): CreditAsk | null {
  if (customer === undefined || customer === '') return null;
  return isUuid(customer)
    ? { kind: 'customer', customer: { accountId: customer.toLowerCase(), name: null } }
    : { kind: 'invalid-link' };
}

/**
 * Store credit (list 24): the credit admins gave or asked for in this Market, as a super list, with
 * Give credit as its button. A link may open a view (`?view=`, or the older `?status=`) and the
 * dialog for one customer (`?customer=`). The page reads the Market's List paging setting and hands
 * the list its zone, and the list reads its own rows. Approving and rejecting stay with their own
 * permission: the list shows them in a row only when the API names them.
 */
export default async function StoreCreditPage({
  searchParams,
}: {
  readonly searchParams: Promise<{
    readonly view?: string | readonly string[];
    readonly status?: string | readonly string[];
    readonly customer?: string | readonly string[];
  }>;
}) {
  const query = await searchParams;
  const asked = one(query.view);
  const old = one(query.status);
  const ask = askOf(one(query.customer));
  const view: View = isView(asked)
    ? asked
    : (OLD_STATUS_VIEWS.find((entry) => entry === old) ?? 'pending');
  // List paging (settings): page numbers only when the Market says so; a value that cannot be
  // read (or may not be read) means Previous and next.
  const [t, mode, host] = await Promise.all([
    getTranslations(),
    serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
    headers(),
  ]);
  const paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const marketId = panelHostFor(panelConfig(), host.get('host'))?.marketId ?? '';
  return (
    <WalletPage
      activeId="store-credit"
      title={t('wallet.list.title')}
      anyOf={[CREDIT_VIEW]}
      // The code dialog says it itself.
      stepUpNote={false}
      body={(session, keys) => (
        <CreditRequestsList
          // A link to another view is a fresh list.
          key={view}
          initialView={view}
          initialAsk={ask}
          can={{
            issue: keys.has(CREDIT_ISSUE),
            customers: keys.has(VIEW_KEY),
            settings: keys.has(SETTINGS_VIEW),
          }}
          paging={paging}
          accountId={session.accountId}
          csrfToken={session.csrfToken}
          marketId={marketId}
          zone={localZone(session.timezone, session.marketTimezone)}
        />
      )}
    />
  );
}
