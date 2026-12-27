import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import type { AutomaticEmails } from '../../src/marketing/automatic-emails-types.ts';
import { AutomaticEmailsView } from '../../src/marketing/automatic-emails.tsx';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';

const scenario = new URLSearchParams(window.location.search).get('s') ?? 'live';
const off = scenario === 'off';
const none = {
  sent: 0,
  heldOut: 0,
  weeklyLimit: 0,
  noConsent: 0,
  noAddress: 0,
  failed: 0,
  uncertain: 0,
};
const never = { isOn: false, version: 0, lastChanged: null, counts: none };
const unset = { version: 0, reason: null, lastChanged: null };
const TIMES = {
  welcome: { startHours: 1, stopHours: null, minHours: 1, maxHours: 72, ...unset },
  'coupon-ending': { startHours: 72, stopHours: 12, minHours: 6, maxHours: 168, ...unset },
  'win-back': { startHours: 1440, stopHours: null, minHours: 720, maxHours: 4320, ...unset },
};
const by = (byDisplayName: string, hours: number) => ({
  at: new Date(Date.now() - hours * 3_600_000).toISOString(),
  byDisplayName,
  byKind: 'member' as const,
});
const PAGE: AutomaticEmails = {
  mode: off ? 'off' : 'live',
  senderReady: !off,
  holdOutBps: 500,
  days: 30,
  messages: off
    ? (['welcome', 'coupon-ending', 'win-back'] as const).map((message) => ({
        message,
        times: TIMES[message],
        ...never,
      }))
    : [
        {
          message: 'welcome',
          isOn: false,
          version: 2,
          lastChanged: by('Maryam Hosseini', 3),
          times: TIMES.welcome,
          counts: { ...none, sent: 412, heldOut: 21, weeklyLimit: 6 },
        },
        {
          message: 'coupon-ending',
          isOn: true,
          version: 1,
          lastChanged: by('Ali Rezaei', 24 * 9),
          times: TIMES['coupon-ending'],
          counts: { ...none, sent: 1240, heldOut: 61, noConsent: 3, failed: 4, uncertain: 2 },
        },
        {
          message: 'win-back',
          times: {
            ...TIMES['win-back'],
            startHours: 2160,
            version: 1,
            reason: 'Most customers order again within two months',
            lastChanged: by('Maryam Hosseini', 30),
          },
          ...never,
        },
      ],
};
globalThis.fetch = (_input: RequestInfo | URL, init?: RequestInit) =>
  Promise.resolve(
    init?.method === 'PUT'
      ? new Response(
          JSON.stringify({
            statusCode: 403,
            code: 'second-factor.required',
            details: { actionKey: 'notifications.automatic-mail.switch-on' },
          }),
          { status: 403, headers: { 'content-type': 'application/json' } },
        )
      : new Response(JSON.stringify(PAGE), { headers: { 'content-type': 'application/json' } }),
  );

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <StepUpProvider>
      <main className="mx-auto max-w-7xl p-4">
        <PageHeader title={messages['automatic-emails'].title} className="mb-4" />
        <AutomaticEmailsView initial={PAGE} manager={scenario !== 'viewer'} csrfToken="tok" />
      </main>
    </StepUpProvider>
  </NextIntlClientProvider>,
);
