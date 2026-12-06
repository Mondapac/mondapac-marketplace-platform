import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import './shots.css';
import { AccountArea } from '../../src/account/account-area.tsx';
import { AccountSettings } from '../../src/account/settings.tsx';
import { StoreProvider } from '../../src/shell/store-context.tsx';
import { loadAccount } from '../../src/storefront/source.ts';

// The buyer's Settings page in sample mode: the kept language (?language=fa or ar) is no longer
// published, so the Language card shows the one-time notice (phase 10).
const q = new URLSearchParams(location.search);
const language = q.get('language');
const source = { ...(await loadAccount()), live: false };

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <StoreProvider live={false} initialCustomer={source.customer}>
      <main>
        <AccountArea source={source}>
          <AccountSettings palette="B" textSize="auto" languages={['en']} language={language} />
        </AccountArea>
      </main>
    </StoreProvider>
  </NextIntlClientProvider>,
);
