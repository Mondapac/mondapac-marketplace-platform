import { getTranslations } from 'next-intl/server';
import { ReferSeller } from '../../../src/referrals/refer-seller.tsx';
import { SELLER_REFERRAL_PERMISSION } from '../../../src/referrals/types.ts';
import { marketingPage } from '../../../src/server/marketing-page.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('referrals.title') };
}

export default function ReferSellerPage() {
  return marketingPage({
    activeId: 's_refer_seller',
    titleKey: 'referrals.title',
    noAccessKey: 'referrals.no-access',
    viewKeys: [SELLER_REFERRAL_PERMISSION],
    render: (session, zone) => <ReferSeller timeZone={zone} csrfToken={session.csrfToken} />,
  });
}
