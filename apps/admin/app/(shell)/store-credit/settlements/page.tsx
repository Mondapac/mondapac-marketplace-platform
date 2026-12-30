import { getTranslations } from 'next-intl/server';
import { VIEW_KEY } from '../../../../src/customers/security-types.ts';
import { localZone } from '../../../../src/shared/format.ts';
import { CREDIT_VIEW } from '../../../../src/wallet/types.ts';
import { WaitingSettlementsList } from '../../../../src/wallet/waiting-settlements.tsx';
import { WalletPage } from '../../../../src/wallet/wallet-page.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('wallet.settlements.title') };
}

/**
 * The settlements and take-backs of store credit that wait for a second admin (`wallet.credit.view`). A short
 * queue, not a list with filters: a customer has at most one, and each expires. The API names the
 * rows this admin may decide.
 */
export default async function SettlementsPage() {
  const t = await getTranslations();
  return (
    <WalletPage
      activeId="store-credit"
      title={t('wallet.settlements.title')}
      anyOf={[CREDIT_VIEW]}
      // The code dialog says it itself.
      stepUpNote={false}
      body={(session, keys) => (
        <WaitingSettlementsList
          csrfToken={session.csrfToken}
          zone={localZone(session.timezone, session.marketTimezone)}
          canOpenCustomers={keys.has(VIEW_KEY)}
        />
      )}
    />
  );
}
