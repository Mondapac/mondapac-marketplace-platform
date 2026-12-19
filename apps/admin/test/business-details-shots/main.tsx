import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { BusinessDetailsPanel } from '../../src/business-details/business-details-panel.tsx';
import { CODES } from '../../src/business-details/types.ts';

const hash = window.location.hash.slice(1);
const FILLED: Readonly<Record<string, string>> = {
  'business-legal-name': 'MONDA PAC PTY LTD',
  'business-trading-name': 'Mondapac',
  'company-abn': '66703524752',
  'business-address-street': 'U 10 80 Hornibrook Esp',
  'business-address-city': 'Clontarf',
  'business-address-state': 'QLD',
  'business-address-postcode': '4019',
  'business-address-country': 'AU',
};
const filled = hash !== 'empty';
const settings = CODES.map((code) => ({
  code,
  value: filled ? FILLED[code]! : 'none',
  version: filled ? 1 : 0,
  updatedAt: null,
  review: { reviewed: false, risk: 'low' },
}));

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <div className="mx-auto max-w-6xl p-4">
      <BusinessDetailsPanel initial={{ settings }} canManage={hash !== 'readonly'} csrfToken="t" />
    </div>
  </NextIntlClientProvider>,
);
