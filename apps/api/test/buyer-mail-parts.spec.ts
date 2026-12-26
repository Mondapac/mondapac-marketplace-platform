// The customer's order mails, cart reminders and review requests, as typed parts (email texts plan
// PR 0.1): what the buyer receives is pinned byte by byte, in English and, right to left, in Persian.
//
// The snapshot holds the subject, the plain text, the parts the layout shows and the SHA-256 of the
// HTML. It was made against the mails of main before the change: the English ones and every subject
// and plain text are the same bytes. A changed snapshot is a changed buyer mail, which needs the
// owner's OK, or a changed layout of the email standard.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Money } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import {
  itemUnavailableRefundMail,
  orderAcceptedMail,
  orderCancelledMail,
  orderConfirmationMail,
  orderReadyMail,
  orderReadyPickupMail,
  orderRefundedMail,
  orderShippedMail,
} from '../src/modules/notifications/application/customer-order-mail';
import {
  messageOf,
  renderMail,
  type TypedMail,
} from '../src/modules/notifications/application/typed-mail';
import { renderTemplate } from '../src/modules/notifications/domain/message-templates';
import { AUSPOST_TRACKING_URL } from '../src/modules/shipping/infrastructure/auspost-carrier';
import { DOORDASH_TRACKING_HOSTS } from '../src/modules/shipping/infrastructure/doordash-drive-carrier';
import { UBER_TRACKING_HOSTS } from '../src/modules/shipping/infrastructure/uber-direct-carrier';
import { ZOOM2U_TRACKING_HOSTS } from '../src/modules/shipping/infrastructure/zoom2u-carrier';
import { LaidOutMailTransport } from '../src/platform/mail/layout/laid-out-mail-transport';
import { readMailText } from '../src/platform/mail/layout/mail-document';
import type { MailMessage, OutgoingMail } from '../src/platform/mail/mail-transport';
import { MAIL_KEY_MOVES } from '../src/platform/mail/texts/body-carry-over';
import { withFooterLines } from '../src/platform/mail/texts/compose-mail';
import { TYPED_MAILS } from '../src/platform/mail/texts/mail-registry';

const fixture = JSON.parse(
  readFileSync(join(__dirname, 'fixtures', 'buyer-mail-bodies-fa.json'), 'utf8'),
) as { old: Record<string, string>; byHand: Record<string, string> };

/** The Persian texts under today's keys, as the key sync carries them, and the rest by hand. */
function persian(): Record<string, string> {
  const texts: Record<string, string> = { ...fixture.old };
  for (const { from, split } of MAIL_KEY_MOVES) {
    for (const [key, text] of split(fixture.old[from]!) ?? []) texts[key] = text;
    delete texts[from];
  }
  return { ...texts, ...fixture.byHand };
}

const { marketId } = testMarketContext('AU', 'default');
const SITE = 'https://www.mondapac.com.au';
const aud = (amount: bigint): Money => ({ amount, currency: 'AUD' });
const LINES = [
  { name: 'Saffron threads, 4 g', quantity: 1 },
  { name: null, quantity: 12 },
  { name: 'زعفران <b> & "x"', quantity: 2 },
];

function mails(translated?: Record<string, string>): Readonly<Record<string, TypedMail>> {
  const order = { reference: 'MP-24F7-K9Q2', orderUrl: `${SITE}/account/orders/1`, translated };
  const shipped = { ...order, carrier: 'Australia Post', trackingRef: null };
  const refund = (reason: string) =>
    orderRefundedMail({ ...order, locale: 'en-AU', reason, amount: aud(123456n) });
  const reminder = (id: 'cart-reminder-first' | 'cart-reminder-second') =>
    renderMail(`notifications.${id}`, { lineCount: '3', cartUrl: `${SITE}/cart` }, translated);
  const review = (id: 'review-request-first' | 'review-request-second') =>
    renderMail(`notifications.${id}`, { reviewsUrl: `${SITE}/account/reviews` }, translated);
  return {
    'order-confirmation': orderConfirmationMail({ ...order, lines: LINES }),
    'order-confirmation:no-lines': orderConfirmationMail({ ...order, lines: [] }),
    'order-confirmation-accepted': orderConfirmationMail({
      ...order,
      lines: LINES,
      acceptance: 'accepted',
    }),
    'order-confirmation-awaiting': orderConfirmationMail({
      ...order,
      lines: LINES,
      acceptance: 'awaiting',
    }),
    'order-accepted': orderAcceptedMail(order),
    'order-ready': orderReadyMail(order),
    'order-ready-pickup': orderReadyPickupMail(order),
    'order-shipped': orderShippedMail(shipped),
    'order-shipped:number': orderShippedMail({ ...shipped, trackingRef: 'AP1' }),
    'order-shipped:link': orderShippedMail({ ...shipped, trackingUrl: 'https://t.example/x' }),
    'order-shipped:number-and-link': orderShippedMail({
      ...shipped,
      trackingRef: 'AP1',
      trackingUrl: 'https://t.example/x',
    }),
    'item-unavailable-refund': itemUnavailableRefundMail({
      ...order,
      locale: 'en-AU',
      units: 2,
      amount: aud(2400n),
    }),
    'order-cancelled': orderCancelledMail({ ...order, locale: 'en-AU', amount: aud(2400n) }),
    'refund:damaged': refund('damaged'),
    'refund:seller-rejected': refund('seller-rejected'),
    'refund:acceptance-expired': refund('acceptance-expired'),
    'refund:not-ready-in-time': refund('not-ready-in-time'),
    'refund:not-collected': refund('not-collected'),
    'refund:customer-cancelled': refund('customer-cancelled'),
    'cart-reminder-first': reminder('cart-reminder-first'),
    'cart-reminder-second': reminder('cart-reminder-second'),
    'review-request-first': review('review-request-first'),
    'review-request-second': review('review-request-second'),
  };
}

function messageFor(mail: TypedMail, texts?: Record<string, string>): MailMessage {
  const own = messageOf(
    mail,
    texts === undefined ? undefined : { language: 'fa', messages: texts },
  );
  const message = {
    ...own,
    to: 'someone@example.test',
    from: { address: 'no-reply@mondapac.com.au', name: 'Mondapac' },
    marketId,
  };
  if (mail.family !== 'marketing') return message;
  const { text: footer } = renderTemplate(
    'marketing-footer',
    'en-AU',
    {
      senderName: 'Mondapac',
      unsubscribeUrl: `${SITE}/u?t=1`,
      contactEmail: 'support@mondapac.com.au',
    },
    texts,
  );
  return {
    ...message,
    text: `${own.text.replace(/\s+$/u, '')}\n${footer}\n`,
    document: withFooterLines(mail.document, footer),
    listUnsubscribe: 'https://u.test',
  };
}

async function layOut(message: MailMessage): Promise<OutgoingMail> {
  const sent: OutgoingMail[] = [];
  const adapter = {
    send: (mail: OutgoingMail) => {
      sent.push(mail);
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
      linkOrigins: [SITE],
      trackingHosts: ['t.example'],
    }),
  ).send(message);
  return sent[0]!;
}

const FA = persian();
const ENGLISH = Object.entries(mails());
const PERSIAN = Object.entries(mails(FA));

const pinned = async (message: MailMessage) => {
  const mail = await layOut(message);
  return {
    subject: mail.subject,
    text: mail.text,
    document: message.document,
    htmlSha256: createHash('sha256').update(mail.html!).digest('hex'),
  };
};

it("lets the shipped mail link to the tracking page of each of the Market's fleets", () => {
  const { mailLayout } = JSON.parse(
    readFileSync(join(__dirname, '../../../config/markets/AU.json'), 'utf8'),
  ) as { mailLayout: { trackingHosts: string[] } };
  expect(mailLayout.trackingHosts).toEqual(
    expect.arrayContaining([
      new URL(AUSPOST_TRACKING_URL('AP1')).hostname,
      DOORDASH_TRACKING_HOSTS.exact,
      UBER_TRACKING_HOSTS.exact,
      ZOOM2U_TRACKING_HOSTS.exact,
    ]),
  );
});

it('covers every mail with typed parts', () => {
  expect(new Set(ENGLISH.map(([, { mail }]) => mail))).toEqual(new Set(Object.keys(TYPED_MAILS)));
});

describe.each(ENGLISH)('%s in English', (_name, mail) => {
  it('is what the buyer got before, byte by byte', async () => {
    expect(await pinned(messageFor(mail))).toMatchSnapshot();
  });

  it('is laid out from its parts as the text was read before', async () => {
    const { document, ...message } = messageFor(mail);
    expect(document).toBeDefined();
    const { family, subject, text } = message;
    expect(document!.body).toBe(readMailText(text, family, subject).body);
    const typed = await layOut({ ...message, document });
    const read = await layOut(message);
    expect(typed.text).toBe(read.text);
    // Only a typed part may link to a delivery company; a text that is read never does.
    if (document!.actions.some(({ tracking }) => tracking)) {
      expect(typed.html).toContain('href="https://t.example/x"');
      expect(read.html).not.toContain('href="https://t.example/x"');
    } else {
      expect(typed.html).toBe(read.html);
    }
  });
});

describe.each(PERSIAN)('%s in Persian', (_name, mail) => {
  it('is pinned, right to left and wholly from the translated parts', async () => {
    expect(mail.translated).toBe(true);
    const message = messageFor(mail, FA);
    expect(await pinned(message)).toMatchSnapshot();
    const { html } = await layOut(message);
    expect(html).toContain('<html lang="fa" dir="rtl">');
    // The layout is mirrored: values end at the left edge, the bar of a notice is round on the right.
    expect(html).not.toContain('<td align="right"');
    expect(html).not.toContain('border-radius:12px 0 0 12px');
    // The same kinds of blocks as the English mail: no part is told by its words.
    const english = ENGLISH.find(([name]) => name === _name)![1];
    expect(mail.document.blocks.map(({ kind }) => kind)).toEqual(
      english.document.blocks.map(({ kind }) => kind),
    );
    expect(mail.document.actions).toHaveLength(english.document.actions.length);
  });
});
