// The mails of `notifications` to sellers, admins and support as typed parts (email texts plan PR 2.2): what
// the reader receives is pinned byte by byte. The snapshot holds the subject, the plain text and the SHA-256
// of the HTML as they leave the transport. It was made with the code of before the parts, so a changed
// snapshot is a changed mail or a changed layout of the email standard.
import { commissionChangeMails } from './support/commission-change-samples';
import { createHash } from 'node:crypto';
import { Temporal } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import {
  emailSendingTestMail,
  mailTextChangedMail,
  offerQueueBacklogMail,
  seoIndexingChangedMail,
  supportMessageMail,
} from '../src/modules/notifications/application/admin-mails';
import {
  firstProductLiveMail,
  noProductYetMail,
  payoutAccountChangedMail,
  payoutAccountReminderMail,
  sellerNewOrderMail,
  sellerOrderDisputedMail,
} from '../src/modules/notifications/application/seller-mails';
import { LaidOutMailTransport } from '../src/platform/mail/layout/laid-out-mail-transport';
import type { OutgoingMail } from '../src/platform/mail/mail-transport';
import type { EnglishMail } from '../src/platform/mail/texts/compose-in-force';
import { mailDefinition, MAILS_WITH_PARTS } from '../src/platform/mail/texts/mail-registry';
import { NO_EDITED_TEXTS as NONE } from '../src/platform/mail/texts/mail-texts-in-force';

const { marketId } = testMarketContext('AU', 'default');
const PANEL = 'https://seller.au.mondapac.test';
/** A name with characters that HTML, a slot or a label could trip over. */
const ODD = 'Büyük {reference} <b> & "Sons": No. 5 $&';

function mails(): Readonly<Record<string, EnglishMail>> {
  const reference = 'MP-7K3D-9QXA-2';
  const panelUrl = `${PANEL}/sign-in`;
  const backlog = { limits: { count: 50, hours: 24 }, marketId: 'AU' };
  const message = {
    name: 'Sara Ahmadi',
    email: 'sara@example.com',
    orderReference: 'MP-7K3D-9QXA',
    topic: 'order-problem',
    message: 'One jar arrived broken.',
  } as const;
  const change = {
    emails: 'Shipped',
    changedByName: 'Ada',
    at: Temporal.Instant.from('2027-01-10T02:00:00Z'),
    timezone: 'Australia/Brisbane',
    marketId: 'AU',
  };
  return {
    'new-order': sellerNewOrderMail(
      {
        reference,
        lines: [
          { name: 'Saffron threads, 4 g', quantity: 1 },
          { name: 'Loose black tea, 500 g', quantity: 2 },
        ],
      },
      NONE,
    ),
    'new-order:odd': sellerNewOrderMail(
      {
        reference,
        lines: [
          { name: `${ODD}\r\nBcc: x`, quantity: 12 },
          { name: null, quantity: 1 },
        ],
      },
      NONE,
    ),
    'order-disputed': sellerOrderDisputedMail({ reference }, NONE),
    'first-product-live': firstProductLiveMail(
      { productName: 'Medjool dates, 1 kg', panelUrl },
      NONE,
    ),
    'first-product-live:odd': firstProductLiveMail(
      { productName: `${ODD}\r\nBcc: x`, panelUrl },
      NONE,
    ),
    'first-product-live:no-name': firstProductLiveMail({ productName: null, panelUrl }, NONE),
    'payout-account-changed': payoutAccountChangedMail({ panelUrl }, NONE),
    'payout-account-reminder': payoutAccountReminderMail({ panelUrl }, NONE),
    'no-product-yet': noProductYetMail({ panelUrl }, NONE),
    ...commissionChangeMails(panelUrl),
    'offer-queue:size': offerQueueBacklogMail(
      { ...backlog, reason: 'size', count: 51, hours: 0 },
      NONE,
    ),
    'offer-queue:age': offerQueueBacklogMail(
      { ...backlog, reason: 'age', count: 1, hours: 25 },
      NONE,
    ),
    'offer-queue:both': offerQueueBacklogMail(
      { ...backlog, limits: { count: 1, hours: 1 }, reason: 'both', count: 2, hours: 1 },
      NONE,
    ),
    'seo-indexing:on': seoIndexingChangedMail({ indexing: 'on', version: 7, marketId: 'AU' }, NONE),
    'seo-indexing:off': seoIndexingChangedMail(
      { indexing: 'off', version: 12, marketId: 'ZZ' },
      NONE,
    ),
    'email-sending-test': emailSendingTestMail('AU'),
    'mail-text-changed:published': mailTextChangedMail({ ...change, action: 'published' }),
    'mail-text-changed:reset': mailTextChangedMail({
      ...change,
      action: 'reset',
      changedByName: null,
      marketId: 'ZZ',
    }),
    'mail-text-changed:all-reset': mailTextChangedMail({
      ...change,
      action: 'all-reset',
      emails: 'All that were edited (7)',
      changedByName: 'Zoë O’Neil {at} https://evil.test',
    }),
    'support-message': supportMessageMail(message, NONE),
    'support-message:no-order': supportMessageMail(
      { ...message, orderReference: null, topic: 'other' },
      NONE,
    ),
    'support-message:odd': supportMessageMail(
      {
        ...message,
        name: ODD,
        // No line "Label: value": the layout made it a fact before, and a plain paragraph now.
        message:
          'Hello,\n\nIt came late {name} $&, and one <b>jar</b> & "lid" was broken.\n\nThank you\nSara',
      },
      NONE,
    ),
  };
}

async function layOut(mail: EnglishMail): Promise<OutgoingMail> {
  const sent: OutgoingMail[] = [];
  const adapter = {
    send: (outgoing: OutgoingMail) => {
      sent.push(outgoing);
      return Promise.resolve();
    },
  };
  await new LaidOutMailTransport(adapter, () =>
    Promise.resolve({
      locale: 'en-AU',
      html: true,
      assetBaseUrl: 'https://a.test/l',
      supportEmail: 's@x.test',
      companyLine: 'C',
      linkOrigins: [PANEL],
      trackingHosts: [],
    }),
  ).send({
    ...mail,
    to: 'someone@example.test',
    from: { address: 'no-reply@mondapac.com.au', name: 'Mondapac' },
    marketId,
  });
  return sent[0]!;
}

it('covers every mail with parts of notifications that is not to a customer', () => {
  const ids = MAILS_WITH_PARTS.filter(
    (id) => id.startsWith('notifications.') && mailDefinition(id).recipient !== 'customer',
  );
  expect(new Set(Object.values(mails()).map(({ mail }) => mail))).toEqual(new Set(ids));
});

describe.each(Object.entries(mails()))('%s', (_name, mail) => {
  it('is what the reader got before, byte by byte', async () => {
    const { subject, text, html } = await layOut(mail);
    expect({
      subject,
      text,
      htmlSha256: createHash('sha256').update(html!).digest('hex'),
    }).toMatchSnapshot();
  });
});
