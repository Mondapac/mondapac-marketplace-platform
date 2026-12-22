import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import './shots.css';
import { AssistantWidget, type PhotoApi } from '../../src/assistant/assistant-widget.tsx';
import type { AssistantSetup } from '../../src/assistant/assistant.ts';
import { StoreProvider } from '../../src/shell/store-context.tsx';

// Buyer assistant stage 3 for review: the camera button, and the list read from a photo, with
// "not sure" lines (?v=check), or a photo with no list (?v=empty). Mock data only.
const view = new URLSearchParams(location.search).get('v') ?? 'check';
const SETUP: AssistantSetup = {
  chatUrl: '/api/assistant',
  guestsAllowed: true,
  welcomeText: null,
  supportEmail: 'help@example.com',
  retentionDays: 30,
  csrfToken: null,
  quickPrompts: [],
  preview: false,
  listPhoto: true,
};
const photo: PhotoApi = {
  shrink: () => Promise.resolve({ kind: 'ok', data: 'QUJD' }),
  read: () =>
    Promise.resolve(
      view === 'empty'
        ? { ok: false, refusal: { kind: 'empty' } }
        : {
            ok: true,
            list: {
              lines: [
                { text: 'basmati rice', quantity: 2, unit: 'kg', unsure: false },
                { text: 'lamb mince', quantity: 500, unit: 'g', unsure: false },
                { text: 'milk', quantity: null, unit: null, unsure: false },
                { text: 'medjool dates', quantity: 1, unit: 'box', unsure: true },
                { text: 'flat bread', quantity: null, unit: null, unsure: false },
                { text: 'saffron', quantity: null, unit: null, unsure: true },
              ],
              truncated: false,
            },
          },
    ),
};
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <StoreProvider initialCustomer={null}>
      <main style={{ minHeight: '100vh' }} />
      <AssistantWidget setup={SETUP} photo={photo} />
    </StoreProvider>
  </NextIntlClientProvider>,
);
