import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import './shots.css';
import { AUTOMATIC_EMAILS_VIEW } from '../../src/marketing/automatic-emails-types.ts';
import { EmailTextPage } from '../../src/mail-texts/email-text-page.tsx';
import { EmailsView } from '../../src/mail-texts/emails-view.tsx';
import {
  EMAIL_TEXTS_EDIT,
  EMAIL_TEXTS_PUBLISH,
  EMAIL_TEXTS_VIEW,
  type EmailRow,
} from '../../src/mail-texts/types.ts';
import { emails, historyOf, previewOf } from './sample-email.ts';

// Screenshots of the Emails super list with sample data (never committed output).

const row = (mail: string, over: Partial<EmailRow>): EmailRow => ({
  id: mail,
  mail,
  state: null,
  name: mail,
  recipient: 'customer',
  topic: 'order',
  sentWhen: 'when a buyer places an order',
  subject: 'We have your order {orderNumber}',
  version: 0,
  editability: 'editable',
  isEdited: false,
  hasDraft: false,
  attention: [],
  outdatedLanguages: [],
  changedAt: null,
  changedByName: null,
  ...over,
});

const rows: EmailRow[] = [
  row('ordering.confirmation', { name: 'Order confirmation' }),
  row('ordering.shipped', {
    name: 'Order on its way',
    sentWhen: 'when a seller hands a parcel to the courier',
    subject: 'Your order {orderNumber} is on its way',
    isEdited: true,
    hasDraft: true,
    version: 4,
    attention: ['translation-outdated'],
    outdatedLanguages: ['fa', 'ar', 'tr'],
    changedAt: '2026-12-20T02:00:00.000Z',
    changedByName: 'Sample Admin',
  }),
  row('ordering.cancelled', {
    name: 'Order cancelled',
    sentWhen: 'when an order is cancelled before it is sent',
    subject: 'Your order {orderNumber} was cancelled',
    isEdited: true,
    version: 2,
    attention: ['misfit', 'default-changed'],
    changedAt: '2026-12-12T02:00:00.000Z',
    changedByName: 'Another Admin With A Long Name',
  }),
  row('identity.exists', {
    name: 'Account already exists',
    topic: 'account',
    sentWhen: 'when somebody signs up with an address that has an account',
    subject: 'You already have a Mondapac account',
    hasDraft: true,
    version: 1,
    changedAt: '2026-12-25T02:00:00.000Z',
    changedByName: 'Sample Admin',
  }),
  row('identity.sign-in', {
    name: 'Admin sign-in code',
    recipient: 'admin',
    topic: 'security',
    sentWhen: 'when an admin signs in',
    subject: 'Your sign-in code',
    editability: 'view-only',
  }),
  row('identity.password', {
    name: 'Password changed',
    topic: 'security',
    sentWhen: 'after a password is changed',
    subject: 'Your password was changed',
    editability: 'view-only',
  }),
  row('sellers.welcome', {
    name: 'Seller application received',
    recipient: 'seller',
    topic: 'account',
    sentWhen: 'when a seller sends their application',
    subject: null,
    editability: 'not-yet',
  }),
];

const state = new URLSearchParams(location.search).get('state') ?? 'list';
/** The email of the editor; absent: the list. */
const one = new URLSearchParams(location.search).get('email') ?? '';
const conflict = '{"code":"notifications.conflict"}';
/** What somebody else saved first. */
const theirs = {
  version: 5,
  draft: {
    version: 5,
    text: {
      ...emails[one]?.draft?.text,
      texts: { ...emails[one]?.draft?.text.texts, heading: 'Your parcel has left the store' },
    },
    isBaseChanged: false,
    problems: [],
    warnings: [],
  },
};
const json = (body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  );
window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
  if (url.endsWith('/preview')) {
    if (state === 'failed') return Promise.resolve(new Response('{}', { status: 500 }));
    return json(previewOf(one, JSON.parse(init?.body as string) as never));
  }
  if (url.includes('/history')) return json(historyOf);
  if (init?.method === 'PUT') return Promise.resolve(new Response(conflict, { status: 409 }));
  if (emails[one] !== undefined && url.includes(emails[one].mail))
    return json({ ...emails[one], ...theirs });
  if (url.includes('/counts')) {
    return json({
      counts: {
        all: 104,
        customers: 46,
        sellers: 38,
        admins: 12,
        agents: 8,
        edited: 2,
        attention: 2,
      },
    });
  }
  if (url.includes('saved-filters')) return json({ filters: [] });
  const items = state === 'empty' ? [] : rows;
  return json({
    isEditingOn: false,
    isTranslationStateKnown: true,
    editors: [{ id: '0190a000-0000-7000-8000-000000000001', name: 'Sample Admin' }],
    items,
    total: state === 'empty' ? 0 : 104,
    page: 1,
    pageSize: 25,
    paging: 'pages',
    hasNext: state !== 'empty' && !url.includes('pageSize=100'),
  });
};

const permissionKeys = [
  EMAIL_TEXTS_VIEW,
  EMAIL_TEXTS_EDIT,
  EMAIL_TEXTS_PUBLISH,
  AUTOMATIC_EMAILS_VIEW,
];
const shown = emails[one];
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      {shown === undefined ? (
        <>
          <PageHeader title="Emails" className="mb-4" />
          <EmailsView
            permissionKeys={permissionKeys}
            csrfToken="tok"
            address="admin@example.com"
            paging="pages"
            accountId="a1"
            marketId="AU"
            zone="Australia/Brisbane"
          />
        </>
      ) : (
        <EmailTextPage
          initial={shown}
          permissionKeys={permissionKeys}
          csrfToken="tok"
          address="admin@example.com"
          zone="Australia/Brisbane"
        />
      )}
    </main>
  </NextIntlClientProvider>,
);
