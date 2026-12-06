import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { AdminNotifications } from '../../src/notifications/admin-notifications.tsx';

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <div className="flex justify-end p-3">
      <AdminNotifications csrfToken="tok" />
    </div>
  </NextIntlClientProvider>,
);
