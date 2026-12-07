import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { Tabs } from '@mondapac/ui';
import { SellerHeader } from '../../src/sellers/seller-header.tsx';

const scenario = new URLSearchParams(window.location.search).get('s') ?? 'approved';
const SELLER = '0190a000-0000-7000-8000-000000000001';
const suspended = scenario === 'suspended';
window.fetch = () => Promise.resolve(new Response('{}', { status: 200 }));
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="flex flex-col gap-6 bg-canvas p-4 text-fg sm:p-8">
      <SellerHeader
        sellerId={SELLER}
        storeName="Cedar Lane Halal Meats"
        accessLabel={suspended ? 'Suspended' : 'Approved'}
        accessTone={suspended ? 'critical' : 'success'}
        access={suspended ? 'suspended' : 'approved'}
        storeUrl="https://shop.example.test/s/cedar-lane"
        canSeeOrders
        canSuspend
        canResetOwner
        canRecalculate
        csrfToken="csrf"
      />
      <Tabs
        label="Seller sections"
        activeId="selling"
        items={[
          ['overview', 'Overview'],
          ['business', 'Business details'],
          ['selling', 'Selling & delivery'],
          ['money', 'Money'],
          ['plan', 'Plan & features'],
        ].map(([id, label]) => ({ id: id!, label: label!, href: `/sellers/${SELLER}?tab=${id}` }))}
      />
    </main>
  </NextIntlClientProvider>,
);
