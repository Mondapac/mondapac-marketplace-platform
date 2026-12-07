import { HelpButton, HelpProvider } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import {
  SellerAssistantButton,
  SellerAssistantPanel,
  SellerAssistantProvider,
} from '../../src/assistant/seller-assistant.tsx';

// A stand-in top bar and Offers page around the real button and panel.
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" timeZone="Australia/Brisbane" messages={messages}>
    <HelpProvider>
      <SellerAssistantProvider enabled>
        <header className="sticky top-0 z-30 flex h-(--mp-size-topbar) items-center gap-2 border-b border-line bg-surface px-4">
          <span className="flex-1 text-lg font-semibold text-fg">Offers</span>
          <HelpButton label="Help" />
          <SellerAssistantButton />
        </header>
        <main className="flex flex-col gap-2 p-4 text-sm text-fg">
          {Array.from({ length: 14 }, (_, i) => (
            <div key={i} className="rounded-md border border-line bg-surface p-3">
              Offer {i + 1} · Basmati rice 5 kg · $18.50 · 24 in stock
            </div>
          ))}
        </main>
        <SellerAssistantPanel csrfToken="shots" supportEmail="support@example.com" />
      </SellerAssistantProvider>
    </HelpProvider>
  </NextIntlClientProvider>,
);
