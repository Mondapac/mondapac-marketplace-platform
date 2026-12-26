import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { BuyingNoticeBanner } from '../../src/buying/buying-notice-banner.tsx';
import { BUYING_CLOSED_REASONS, type BuyingNoticeView } from '../../src/buying/types.ts';

// A throwaway page: every form of the notice on Home about the store's GST status.
const notices: readonly BuyingNoticeView[] = [
  { state: 'warning', settleBy: '2027-01-08T03:00:00Z', overdue: false, closes: false },
  { state: 'warning', settleBy: '2027-01-08T03:00:00Z', overdue: false, closes: true },
  { state: 'warning', settleBy: '2027-01-08T03:00:00Z', overdue: true, closes: false },
  ...BUYING_CLOSED_REASONS.map((reason) => ({ state: 'closed' as const, reason })),
];

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <div className="flex flex-col gap-6 p-4">
      <h1 className="m-0 text-xl font-semibold text-fg">Dashboard</h1>
      {notices.map((notice) => (
        <BuyingNoticeBanner
          key={notice.state === 'closed' ? notice.reason : `${notice.overdue}-${notice.closes}`}
          notice={notice}
          zone="Australia/Brisbane"
          supportEmail="sellers@example.com"
        />
      ))}
    </div>
  </NextIntlClientProvider>,
);
