import { followingDefaults } from '../../../../test/support/followed-texts';
import { err, money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { expectSystemOnly } from '../../../../test/support/system-only-denial';
import { editedMail } from '../../../../test/support/edited-mail-texts';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import type { EventDelivery } from '../../../platform/events/event-delivery';
import { MailSendError, type MailMessage } from '../../../platform/mail/mail-transport';
import { NO_EDITED_TEXTS } from '../../../platform/mail/texts/mail-texts-in-force';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { partKey } from '../../../platform/mail/texts/compose-mail';
import { TYPED_MAILS } from '../../../platform/mail/texts/mail-registry';
import type { CatalogFacade } from '../../catalog';
import type { ContactEmailTarget, IdentityFacade } from '../../identity';
import type { LanguagesFacade, TranslationCatalogue } from '../../languages';
import type { OrderingFacade, OrderNotice, RefundNotice, ShipmentNotice } from '../../ordering';
import { ConfigNotificationsPolicy } from '../infrastructure/config-notifications-policy';
import type { OrderMailDependencies } from './order-mail-flow';
import type { BuyerOrderMailRecord } from './ports/buyer-order-mail.repository';
import { mailInstant } from '../domain/automatic-mail';
import { mailAmount } from '../domain/order-mail';
import { SendItemUnavailableRefundMail } from './use-cases/send-item-unavailable-refund-mail.use-case';
import { SendOrderAcceptedMail } from './use-cases/send-order-accepted-mail.use-case';
import { SendOrderConfirmationMail } from './use-cases/send-order-confirmation-mail.use-case';
import { SendOrderReadyMail } from './use-cases/send-order-ready-mail.use-case';
import { SendOrderShippedMail } from './use-cases/send-order-shipped-mail.use-case';
import { SendSellerNewOrderMail } from './use-cases/send-seller-new-order-mail.use-case';
import { SendSellerOrderDisputedMail } from './use-cases/send-seller-order-disputed-mail.use-case';

// The two order emails in memory on both Market fixtures (AU in AUD, ZZ in JPY): who gets what,
// that no customer address reaches a seller, that names stay one plain line, that a send
// failure is thrown back to the outbox delivery (never to the payment), and that a repeated
// delivery is marked once.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ORDER = id<'Order'>(0x01);
const REFERENCE = 'MP-7K3D-9QXA';
const ACCOUNT = id<'Account'>(0xa1);
const SELLER_A = id<'Seller'>(0x51);
const SELLER_B = id<'Seller'>(0x52);
const OFFER_1 = id<'Offer'>(0x11);
const OFFER_2 = id<'Offer'>(0x12);
const CUSTOMER_EMAIL = 'buyer.private@customer.example';
const OWNER_A = 'owner.a@seller-a.example';
const OWNER_B = 'owner.b@seller-b.example';
const SENT_AT = Temporal.Instant.from('2026-12-25T01:00:00Z');

const NOTICE: OrderNotice = {
  orderId: ORDER,
  reference: REFERENCE,
  accountId: ACCOUNT,
  placedAt: Temporal.Instant.from('2026-10-17T10:00:00Z'),
  sellerOrders: [
    {
      sellerOrderId: id<'SellerOrder'>(0x21),
      reference: `${REFERENCE}-1`,
      sellerId: SELLER_A,
      deliveryMethod: 'pickup' as const,
      acceptedAtPayment: true,
      collectBy: null,
      lines: [{ offerId: OFFER_1, quantity: 2 }],
    },
    {
      sellerOrderId: id<'SellerOrder'>(0x22),
      reference: `${REFERENCE}-2`,
      sellerId: SELLER_B,
      deliveryMethod: 'pickup' as const,
      acceptedAtPayment: true,
      collectBy: null,
      lines: [{ offerId: OFFER_2, quantity: 1 }],
    },
  ],
};

const SHIPMENT: ShipmentNotice = {
  orderId: ORDER,
  reference: REFERENCE,
  accountId: ACCOUNT,
  sellerOrderId: id<'SellerOrder'>(0x21),
  carrier: 'Australia Post',
  trackingRef: 'AP123456789',
  trackingUrl: null,
};

/** A refund of two units a seller marked unavailable: A$15.00 in AU, ¥1,500 in the ZZ fixture. */
const refundOf = (code: 'AU' | 'ZZ'): RefundNotice => ({
  orderId: ORDER,
  reference: REFERENCE,
  accountId: ACCOUNT,
  refundId: id<'Refund'>(0x31),
  reason: 'item-unavailable',
  requestedBy: 'seller',
  amount: code === 'AU' ? money(1500n, 'AUD') : money(1500n, 'JPY'),
  units: 2,
  orderFullyRefunded: false,
  isLastSettled: true,
  cancelledByAdmin: false,
  refundedTotal: code === 'AU' ? money(1500n, 'AUD') : money(1500n, 'JPY'),
});

describe.each([['AU'], ['ZZ']] as const)('order emails in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const system = testCallContext(market, 'system', 'order-mail-0001');
  const anonymous = testCallContext(market, 'anonymous', 'order-mail-0002');

  let sent: MailMessage[];
  let sendError: Error | null;
  let recorded: BuyerOrderMailRecord[];
  let notice: ReturnType<OrderingFacade['orderNotice']>;
  let shipment: ReturnType<OrderingFacade['shipmentNotice']>;
  let refundNotice: ReturnType<OrderingFacade['refundNotice']>;
  let addresses: Map<string, string | null>;
  let names: Map<Id<'Offer'>, string>;
  let unitOfWork: FakeUnitOfWork;
  let deps: OrderMailDependencies;
  let nextEvent: number;
  let chosenLanguage: string | null;
  let catalogue: TranslationCatalogue | null;

  const delivery = (subscriber: string, eventNo = 1): EventDelivery => ({
    eventId: id<'event'>(0xe0 + eventNo),
    subscriber,
    attempt: 1,
  });
  const keyOf = (target: ContactEmailTarget) =>
    target.kind === 'customer' ? target.accountId : target.sellerId;

  beforeEach(() => {
    sent = [];
    sendError = null;
    recorded = [];
    chosenLanguage = null;
    catalogue = null;
    nextEvent = 1;
    notice = Promise.resolve(ok(NOTICE));
    shipment = Promise.resolve(ok(SHIPMENT));
    refundNotice = Promise.resolve(ok(refundOf(code)));
    addresses = new Map<string, string | null>([
      [ACCOUNT, CUSTOMER_EMAIL],
      [SELLER_A, OWNER_A],
      [SELLER_B, OWNER_B],
    ]);
    names = new Map([
      [OFFER_1, 'Blue <b>Mug</b>\r\nBcc: attacker@evil.example'],
      [OFFER_2, 'Tea & "Biscuits"'],
    ]);
    unitOfWork = new FakeUnitOfWork();
    const ordering = {
      orderNotice: () => notice,
      shipmentNotice: () => shipment,
      refundNotice: () => refundNotice,
    } as unknown as OrderingFacade;
    const catalog = {
      offerNames: () => Promise.resolve(ok(names)),
    } as unknown as CatalogFacade;
    const identity = {
      contactEmailOf: (_context: CallContext, target: ContactEmailTarget) =>
        Promise.resolve(ok(addresses.get(keyOf(target)) ?? null)),
      customerLanguageOf: () => Promise.resolve(ok(chosenLanguage)),
    } as unknown as IdentityFacade;
    const languages = {
      translationCatalogue: (_context: CallContext, language: string) =>
        Promise.resolve(language === chosenLanguage ? catalogue : null),
    } as unknown as LanguagesFacade;
    deps = {
      unitOfWork,
      ordering,
      catalog,
      identity,
      languages,
      mailTexts: { inForce: () => Promise.resolve(NO_EDITED_TEXTS) },
      transport: {
        send: (message) => {
          if (sendError !== null) return Promise.reject(sendError);
          sent.push(message);
          return Promise.resolve();
        },
      },
      policy: new ConfigNotificationsPolicy(markets),
      orderMails: {
        insert: (target, mail) => {
          expect(target).toBe(market);
          recorded.push(mail);
          return Promise.resolve();
        },
      },
      clock: new FixedClock(SENT_AT),
    };
  });

  const confirmation = (eventNo = nextEvent++) =>
    new SendOrderConfirmationMail(gate, deps).execute(system, {
      delivery: delivery('notifications.order-confirmation-mail', eventNo),
      orderId: ORDER,
    });
  const sellerMails = (eventNo = nextEvent++) =>
    new SendSellerNewOrderMail(gate, deps).execute(system, {
      delivery: delivery('notifications.seller-new-order-mail', eventNo),
      orderId: ORDER,
    });

  describe('the record of the mails to the buyer (accounting PR 3.1)', () => {
    it('keeps which mail went out, for which part and when, never the address or the text', async () => {
      await confirmation(1);
      expect(recorded).toEqual([
        {
          eventId: id<'event'>(0xe1),
          orderId: ORDER,
          sellerOrderId: null,
          kind: 'confirmation',
          sentAt: SENT_AT,
        },
      ]);
    });

    it('records nothing for a mail to a seller, a skipped one, a failed one or a second delivery', async () => {
      await sellerMails();
      expect(sent.length).toBeGreaterThan(0);
      addresses.set(ACCOUNT, null);
      await confirmation();
      addresses.set(ACCOUNT, CUSTOMER_EMAIL);
      sendError = new MailSendError('mail.transport-unreachable');
      await expect(confirmation()).rejects.toThrow(MailSendError);
      expect(recorded).toEqual([]);
      sendError = null;
      await confirmation(40);
      await confirmation(40);
      expect(recorded).toHaveLength(1);
    });

    it('records nothing for a blocked address, and does not try again', async () => {
      await confirmation(41);
      // The transport leaves a blocked mail out in silence, unless the sender asks to hear of it.
      expect(sent[0]).toMatchObject({ to: CUSTOMER_EMAIL, whenBlocked: 'fail' });
      recorded.length = 0;
      sendError = new MailSendError('mail.recipient-blocked');
      expect(await confirmation(42)).toEqual(
        ok({ code: 'order-mail.skipped', reason: 'recipient.blocked' }),
      );
      expect(recorded).toEqual([]);
      sendError = null;
      expect(await confirmation(42)).toEqual(ok({ code: 'order-mail.already-handled' }));
      expect(recorded).toEqual([]);
    });
  });

  describe('seller acceptance mails (customer)', () => {
    const withAcceptance = (flags: readonly boolean[]) =>
      Promise.resolve(
        ok({
          ...NOTICE,
          sellerOrders: NOTICE.sellerOrders.map((s, i) => ({
            ...s,
            acceptedAtPayment: flags[i] ?? false,
          })),
        }),
      );
    const acceptedMail = (sellerOrderId: string, eventNo = nextEvent++) =>
      new SendOrderAcceptedMail(gate, deps).execute(system, {
        delivery: delivery('notifications.order-accepted-mail', eventNo),
        orderId: ORDER,
        sellerOrderId,
      });

    it('merges the acceptance into the confirmation when every part was accepted at payment', async () => {
      notice = withAcceptance([true, true]);
      await confirmation();
      expect(sent[0]?.subject).toBe('Order confirmation');
      expect(sent[0]?.text).toContain('The seller has accepted it');
    });

    it('tells the buyer what happens next when every seller still has to accept', async () => {
      notice = withAcceptance([false, false]);
      await confirmation();
      expect(sent[0]?.subject).toBe('Order confirmation');
      expect(sent[0]?.text).toContain('Each seller now has to accept');
      expect(sent[0]?.text).toContain('refunded in full');
    });

    it('sends the plain confirmation for a mix, and never an unfilled slot', async () => {
      notice = withAcceptance([true, false]);
      await confirmation();
      expect(sent[0]?.text).toContain('your order is confirmed.');
      expect(sent[0]?.text).not.toContain('The seller has accepted it');
      expect(sent[0]?.text).not.toMatch(/\{\w+\}/);
    });

    it('mails "a seller accepted your order" once a seller accepts its part', async () => {
      notice = withAcceptance([false, false]);
      const part = String(id<'SellerOrder'>(0x21));
      expect(await acceptedMail(part, 1)).toEqual(ok({ code: 'order-mail.sent', sent: 1 }));
      expect(sent[0]?.to).toBe(CUSTOMER_EMAIL);
      expect(sent[0]?.subject).toBe('A seller accepted your order');
      expect(sent[0]?.text).toContain(`Order reference: ${REFERENCE}`);
      expect(sent[0]?.text).toContain('still cancel that part');
      expect(await acceptedMail(part, 1)).toEqual(ok({ code: 'order-mail.already-handled' }));
    });

    it('sends no accepted mail for a part accepted at payment, and none for an unknown part', async () => {
      notice = withAcceptance([true, true]);
      expect(await acceptedMail(String(id<'SellerOrder'>(0x21)))).toEqual(
        ok({ code: 'order-mail.skipped', reason: 'accepted.at-payment' }),
      );
      expect(await acceptedMail(String(id<'SellerOrder'>(0x99)))).toEqual(
        ok({ code: 'order-mail.skipped', reason: 'order.gone' }),
      );
      expect(sent).toHaveLength(0);
    });

    it('throws a send failure back to the delivery', async () => {
      notice = withAcceptance([false, false]);
      sendError = new MailSendError('mail.transport-unreachable');
      await expect(acceptedMail(String(id<'SellerOrder'>(0x21)), 1)).rejects.toThrow(MailSendError);
      expect(unitOfWork.handled.size).toBe(0);
    });
  });

  describe('buyer language (language module phase 9)', () => {
    /** Every part of the two confirmations: the mail that is sent depends on the Market's rules. */
    const FA = Object.fromEntries(
      (['awaiting', 'accepted'] as const).flatMap((state) => {
        const id = `notifications.order-confirmation-${state}` as const;
        return TYPED_MAILS[id].parts.map((part) => [
          partKey(id, part),
          part.type === 'subject' ? 'تأیید سفارش' : `متن ${part.id}`,
        ]);
      }),
    );
    const published = (messages: Record<string, string>): TranslationCatalogue => ({
      language: 'fa',
      version: 3,
      ...followingDefaults(messages),
    });

    it('writes the confirmation in the language kept on the profile', async () => {
      chosenLanguage = 'fa';
      catalogue = published(FA);
      await confirmation();
      expect(sent).toHaveLength(1);
      expect(sent[0]?.subject).toBe('تأیید سفارش');
      expect(sent[0]?.text).toContain('متن reference: MP-');
      expect(sent[0]?.text).not.toContain('Order reference');
      expect(sent[0]).toMatchObject({ language: 'fa' });
    });

    it.each([
      ['no language chosen', null, published(FA)],
      ['a language that is not Published', 'fa', null],
      ['the default language', 'DEFAULT', published(FA)],
    ])('sends English for %s', async (_name, language, texts) => {
      chosenLanguage = language === 'DEFAULT' ? deps.policy.defaultLocale(market) : language;
      catalogue = texts;
      await confirmation();
      expect(sent[0]?.subject).toBe('Order confirmation');
      expect(sent[0]?.text).toContain('Order reference:');
    });

    it('never mixes two languages: without one part, or its subject, the whole mail is English', async () => {
      chosenLanguage = 'fa';
      for (const left of ['.subject', '.opening']) {
        catalogue = published(
          Object.fromEntries(Object.entries(FA).filter(([key]) => !key.endsWith(left))),
        );
        sent.length = 0;
        await confirmation();
        expect(sent[0]?.subject).toBe('Order confirmation');
        expect(sent[0]?.text).toContain('Order reference:');
        expect(sent[0]?.text).not.toMatch(/[\u0600-\u06FF]/u);
        expect(sent[0]).not.toHaveProperty('language');
      }
    });

    it('sends the words an admin put in force, in English until the translations follow them', async () => {
      chosenLanguage = 'fa';
      catalogue = published(FA);
      const asked: string[] = [];
      const own = TYPED_MAILS['notifications.order-confirmation-accepted'];
      const parts = own.parts.map((part) =>
        part.id === 'opening' ? { ...part, text: 'Our own words.' } : part,
      );
      deps = {
        ...deps,
        mailTexts: {
          inForce: (asking) => {
            asked.push(asking.marketId);
            return Promise.resolve({
              of: (mail) =>
                mail === 'notifications.order-confirmation-accepted' ? { ...own, parts } : null,
            });
          },
        },
      };
      await confirmation();
      expect(asked).toEqual([market.marketId]);
      expect(sent[0]?.text).toContain('Our own words.');
      expect(sent[0]?.text).toContain('Order reference:');
      expect(sent[0]?.text).not.toMatch(/[\u0600-\u06FF]/u);
      expect(sent[0]).not.toHaveProperty('language');
    });

    it('still sends in English when the language cannot be read', async () => {
      (
        deps.identity as unknown as { customerLanguageOf: () => Promise<never> }
      ).customerLanguageOf = () => Promise.reject(new Error('down'));
      await confirmation();
      expect(sent).toHaveLength(1);
      expect(sent[0]?.subject).toBe('Order confirmation');
    });

    it('sends the sellers the words an admin put in force', async () => {
      const edited = editedMail('notifications.seller-new-order', { heading: 'An order came in' });
      deps = {
        ...deps,
        mailTexts: {
          inForce: (asked: MarketContext) =>
            Promise.resolve(asked.marketId === market.marketId ? edited : NO_EDITED_TEXTS),
        },
      };
      await sellerMails();
      expect(sent.map(({ document }) => document!.heading)).toEqual([
        'An order came in',
        'An order came in',
      ]);
    });

    it('keeps seller mails in English', async () => {
      chosenLanguage = 'fa';
      catalogue = published({
        'notifications.seller-new-order.body': 'متن',
        'notifications.seller-new-order.subject': 'سفارش',
      });
      await sellerMails();
      expect(sent.every((mail) => !/[\u0600-\u06FF]/u.test(mail.text))).toBe(true);
    });
  });

  describe('order confirmation (customer)', () => {
    it('is labelled "Order confirmation" and links to the order page by id only', async () => {
      const result = await confirmation();

      expect(result).toEqual(ok({ code: 'order-mail.sent', sent: 1 }));
      expect(sent).toHaveLength(1);
      const mail = sent[0]!;
      const sender = markets.get(market.marketId).identity.mail;
      expect(mail.to).toBe(CUSTOMER_EMAIL);
      expect(mail.from).toEqual({ address: sender.fromAddress, name: sender.fromName });
      expect(mail.subject).toBe('Order confirmation');
      // The tax adviser's answer: the mail never calls itself a tax invoice, and says that it is none.
      expect(mail.subject).not.toMatch(/tax invoice/i);
      expect(mail.text.trimEnd().endsWith('\n\nThis is not a tax invoice.')).toBe(true);
      expect(mail.text.match(/tax invoice/gi)).toHaveLength(1);
      expect(mail.document?.smallPrint).toEqual(['This is not a tax invoice.']);
      const page = markets.get(market.marketId).notifications?.customerOrderPage;
      expect(page).toBeDefined();
      expect(mail.text).toContain(`${page}/${ORDER}`);
      expect(mail.text).toContain(`Order reference: ${REFERENCE}`);
      // The link carries the order id and nothing else: no address, no token, no query.
      const link = /https?:\/\/\S+/.exec(mail.text)![0];
      expect(link).toBe(`${page}/${ORDER}`);
      expect(link).not.toMatch(/[?#@]/);
      expect(link).not.toContain(CUSTOMER_EMAIL);
    });

    it('lists every line with a one-line name and its quantity', async () => {
      await confirmation();
      const text = sent[0]!.text;

      expect(text).toContain('- Blue <b>Mug</b> Bcc: attacker@evil.example x 2');
      expect(text).toContain('- Tea & "Biscuits" x 1');
      // A seller-entered name never adds a line or a header to the message.
      expect(text.split('\n').filter((l) => l.startsWith('Bcc:'))).toEqual([]);
    });

    it('uses a plain fallback for a product without a name', async () => {
      names = new Map();
      await confirmation();
      expect(sent[0]!.text).toContain('- Item x 2');
    });

    it('sends nothing, and marks the delivery, when the customer has no usable address', async () => {
      addresses.set(ACCOUNT, null);
      const result = await confirmation();

      expect(result).toEqual(ok({ code: 'order-mail.skipped', reason: 'recipient.none' }));
      expect(sent).toEqual([]);
      expect(unitOfWork.handled.size).toBe(1);
    });

    it('sends nothing for an order that is gone, and none when the Market has no order page', async () => {
      notice = Promise.resolve(err({ code: 'ordering.order-not-found' as const }));
      expect(await confirmation()).toEqual(
        ok({ code: 'order-mail.skipped', reason: 'order.gone' }),
      );
      notice = Promise.resolve(ok(NOTICE));
      deps = {
        ...deps,
        policy: { ...deps.policy, customerOrderUrl: () => null },
      };
      expect(await confirmation()).toEqual(
        ok({ code: 'order-mail.skipped', reason: 'link.unconfigured' }),
      );
      expect(sent).toEqual([]);
    });

    it('throws a send failure back to the delivery, marks nothing and leaks no address', async () => {
      sendError = new MailSendError('mail.transport-unreachable');
      const attempt = confirmation();

      await expect(attempt).rejects.toThrow(MailSendError);
      await expect(attempt).rejects.not.toThrow(CUSTOMER_EMAIL);
      // Not handled: the outbox retries the delivery, and the retry sends.
      expect(unitOfWork.handled.size).toBe(0);
      sendError = null;
      expect(await confirmation(1)).toEqual(ok({ code: 'order-mail.sent', sent: 1 }));
    });

    it('marks a repeated delivery once', async () => {
      await confirmation(7);
      const again = await confirmation(7);
      expect(again).toEqual(ok({ code: 'order-mail.already-handled' }));
    });

    it('is for the system actor only', async () => {
      const denied = await new SendOrderConfirmationMail(gate, deps).execute(anonymous, {
        delivery: delivery('notifications.order-confirmation-mail'),
        orderId: ORDER,
      });
      expect(denied).toEqual(err({ code: 'access.denied' }));
      expect(sent).toEqual([]);
    });
  });

  describe('new order (sellers)', () => {
    it('sends one mail per seller order with only that seller’s lines', async () => {
      const result = await sellerMails();

      expect(result).toEqual(ok({ code: 'order-mail.sent', sent: 2 }));
      expect(sent.map((m) => m.to)).toEqual([OWNER_A, OWNER_B]);
      const [a, b] = sent as [MailMessage, MailMessage];
      expect(a.subject).toBe('New order');
      expect(a.text).toContain(`Order reference: ${NOTICE.sellerOrders[0]!.reference}`);
      expect(a.text).toContain('Blue <b>Mug</b>');
      expect(a.text).not.toContain('Biscuits');
      expect(b.text).toContain('Tea & "Biscuits" x 1');
      expect(b.text).not.toContain('Mug');
    });

    it('never holds the customer’s address or account id, nor another seller’s address', async () => {
      await sellerMails();
      for (const mail of sent) {
        const everything = JSON.stringify(mail);
        expect(everything).not.toContain(CUSTOMER_EMAIL);
        expect(everything).not.toContain(ACCOUNT);
        expect(everything).not.toMatch(/https?:\/\//);
      }
      expect(JSON.stringify(sent[0])).not.toContain(OWNER_B);
      expect(JSON.stringify(sent[1])).not.toContain(OWNER_A);
    });

    it('skips a seller without a usable owner address and still mails the others', async () => {
      addresses.set(SELLER_A, null);
      const result = await sellerMails();

      expect(result).toEqual(ok({ code: 'order-mail.sent', sent: 1 }));
      expect(sent.map((m) => m.to)).toEqual([OWNER_B]);
    });

    it('tries every seller, then throws the failure back to the delivery', async () => {
      let calls = 0;
      deps = {
        ...deps,
        transport: {
          send: (message) => {
            calls += 1;
            if (message.to === OWNER_A)
              return Promise.reject(new MailSendError('mail.transport-timeout'));
            sent.push(message);
            return Promise.resolve();
          },
        },
      };

      await expect(sellerMails()).rejects.toThrow(/a send failed/);
      expect(calls).toBe(2);
      expect(sent.map((m) => m.to)).toEqual([OWNER_B]);
      expect(unitOfWork.handled.size).toBe(0);
    });

    it('is for the system actor only', async () => {
      const denied = await new SendSellerNewOrderMail(gate, deps).execute(anonymous, {
        delivery: delivery('notifications.seller-new-order-mail'),
        orderId: ORDER,
      });
      expect(denied).toEqual(err({ code: 'access.denied' }));
    });
  });

  describe('payment dispute (seller)', () => {
    const disputed = (sellerId: Id<'Seller'> = SELLER_A, eventNo = nextEvent++) =>
      new SendSellerOrderDisputedMail(gate, deps).execute(system, {
        delivery: delivery('notifications.seller-order-disputed-mail', eventNo),
        orderId: ORDER,
        sellerId,
      });

    it('mails the Owner of the seller the order reference, and nothing of the dispute', async () => {
      const result = await disputed();

      expect(result).toEqual(ok({ code: 'order-mail.sent', sent: 1 }));
      expect(sent.map((m) => m.to)).toEqual([OWNER_A]);
      expect(sent[0]!.subject).toBe('Payment dispute on an order');
      expect(sent[0]!.text).toContain(`A payment on order ${REFERENCE}-1 was disputed.`);
      expect(sent[0]!.text).toContain('on hold until the dispute is closed');
      const everything = JSON.stringify(sent[0]);
      expect(everything).not.toContain(CUSTOMER_EMAIL);
      expect(everything).not.toContain(ACCOUNT);
      expect(everything).not.toContain(OWNER_B);
      expect(everything).not.toMatch(/fraud|card|bank|evidence|https?:\/\//i);
    });

    it('sends the words an admin put in force, with the hold as the code has it', async () => {
      const edited = editedMail('notifications.seller-order-disputed', {
        'next-step': 'See the order in your panel.',
      });
      deps = {
        ...deps,
        mailTexts: {
          inForce: (asked: MarketContext) =>
            Promise.resolve(asked.marketId === market.marketId ? edited : NO_EDITED_TEXTS),
        },
      };
      await disputed();
      expect(sent[0]!.text).toContain('on hold until the dispute is closed');
      expect(sent[0]!.text).toContain('See the order in your panel.');
    });

    it('sends nothing when the seller has no usable owner address, and marks the delivery', async () => {
      addresses.set(SELLER_A, null);
      const result = await disputed();

      expect(result).toMatchObject({ ok: true });
      expect(sent).toEqual([]);
      expect(unitOfWork.handled.size).toBe(1);
    });

    it('tells the buyer until when to collect a pickup, in the time zone of the Market', async () => {
      const mailWith = async (collectBy: Temporal.Instant | null, eventNo: number) => {
        notice = Promise.resolve(
          ok({ ...NOTICE, sellerOrders: NOTICE.sellerOrders.map((s) => ({ ...s, collectBy })) }),
        );
        await new SendOrderReadyMail(gate, deps).execute(system, {
          delivery: delivery('notifications.order-ready-mail', eventNo),
          orderId: ORDER,
          sellerOrderId: String(id<'SellerOrder'>(0x21)),
        });
        return sent.at(-1)!.text;
      };
      const at = Temporal.Instant.from('2027-01-01T05:00:00Z');
      const when = mailInstant(
        at,
        deps.policy.formatLocale(system.market),
        deps.policy.marketTimezone(system.market),
      );
      expect(await mailWith(at, 1)).toContain(
        `Please collect it by ${when}. After that we cancel this part and refund you in full.`,
      );
      const open = await mailWith(null, 2);
      expect(open).not.toContain('Please collect it by');
      expect(open).not.toMatch(/\{\w+\}/);
    });

    it('throws a send failure back to the delivery and marks a repeat once', async () => {
      sendError = new MailSendError('mail.transport-timeout');
      await expect(disputed()).rejects.toThrow();
      expect(unitOfWork.handled.size).toBe(0);
      sendError = null;
      expect(await disputed(SELLER_A, 7)).toEqual(ok({ code: 'order-mail.sent', sent: 1 }));
      // Mail is at least once; the delivery itself is marked handled a single time.
      expect(await disputed(SELLER_A, 7)).toEqual(ok({ code: 'order-mail.already-handled' }));
      expect(unitOfWork.handled.size).toBe(1);
    });

    it('is for the system actor only', async () => {
      const denied = await new SendSellerOrderDisputedMail(gate, deps).execute(anonymous, {
        delivery: delivery('notifications.seller-order-disputed-mail'),
        orderId: ORDER,
        sellerId: SELLER_A,
      });
      expect(denied).toEqual(err({ code: 'access.denied' }));
    });
  });

  describe('shipped (customer)', () => {
    const shipped = (eventNo = nextEvent++, context = system) =>
      new SendOrderShippedMail(gate, deps).execute(context, {
        delivery: delivery('notifications.order-shipped-mail', eventNo),
        orderId: ORDER,
        sellerOrderId: SHIPMENT.sellerOrderId,
      });

    it('mails the customer the carrier, the tracking number and the order link', async () => {
      expect(await shipped()).toEqual(ok({ code: 'order-mail.sent', sent: 1 }));
      const mail = sent[0]!;
      const page = markets.get(market.marketId).notifications?.customerOrderPage;
      expect(mail.to).toBe(CUSTOMER_EMAIL);
      expect(mail.subject).toBe('Shipped');
      expect(mail.text).toContain('Carrier: Australia Post');
      expect(mail.text).toContain('Tracking number: AP123456789');
      expect(mail.text).toContain(`${page}/${ORDER}`);
    });

    it('adds the fleet tracking link only when it is a plain https URL', async () => {
      shipment = Promise.resolve(ok({ ...SHIPMENT, trackingUrl: 'https://track.example.com/d/1' }));
      await shipped();
      expect(sent[0]!.text).toContain('Track your delivery: https://track.example.com/d/1');

      for (const bad of [
        'http://track.example.com/d/1',
        'javascript:alert(1)',
        'https://u:p@track.example.com/',
        '/relative',
      ]) {
        sent.length = 0;
        shipment = Promise.resolve(ok({ ...SHIPMENT, trackingUrl: bad }));
        await shipped();
        expect(sent[0]!.text).not.toContain('Track your delivery');
        expect(sent[0]!.text.split('\n').filter((l) => l.startsWith('Bcc:'))).toEqual([]);
      }
    });

    it('keeps a link with a line break in it on one line', async () => {
      shipment = Promise.resolve(
        ok({ ...SHIPMENT, trackingUrl: 'https://track.example.com/\r\nBcc: a@evil.example' }),
      );
      await shipped();
      const lines = sent[0]!.text.split('\n');
      expect(lines.filter((l) => l.startsWith('Bcc:'))).toEqual([]);
      expect(lines.filter((l) => l.startsWith('Track your delivery: https://'))).toHaveLength(1);
    });

    it('leaves out the tracking line when the seller gave none, and flattens text to one line', async () => {
      shipment = Promise.resolve(
        ok({ ...SHIPMENT, carrier: 'Post\r\nBcc: a@evil.example', trackingRef: null }),
      );
      await shipped();
      const text = sent[0]!.text;
      expect(text).not.toContain('Tracking number');
      expect(text.split('\n').filter((l) => l.startsWith('Bcc:'))).toEqual([]);
    });

    it('sends nothing when the shipment is gone, there is no order page or no address', async () => {
      shipment = Promise.resolve(err({ code: 'ordering.order-not-found' as const }));
      expect(await shipped()).toEqual(ok({ code: 'order-mail.skipped', reason: 'order.gone' }));
      shipment = Promise.resolve(ok(SHIPMENT));
      addresses.set(ACCOUNT, null);
      expect(await shipped()).toEqual(ok({ code: 'order-mail.skipped', reason: 'recipient.none' }));
      addresses.set(ACCOUNT, CUSTOMER_EMAIL);
      deps = { ...deps, policy: { ...deps.policy, customerOrderUrl: () => null } };
      expect(await shipped()).toEqual(
        ok({ code: 'order-mail.skipped', reason: 'link.unconfigured' }),
      );
      expect(sent).toEqual([]);
    });

    it('throws a send failure back to the delivery and marks a repeat once', async () => {
      sendError = new MailSendError('mail.transport-unreachable');
      await expect(shipped(1)).rejects.toThrow(MailSendError);
      expect(unitOfWork.handled.size).toBe(0);
      sendError = null;
      await shipped(1);
      expect(await shipped(1)).toEqual(ok({ code: 'order-mail.already-handled' }));
    });

    it('is for the system actor only', async () => {
      await expectSystemOnly(code, (context) => shipped(1, context));
      expect(sent).toEqual([]);
    });
  });
  describe('item unavailable, refunded (customer, decision 6)', () => {
    const unavailableMail = (eventNo = nextEvent++, context = system) =>
      new SendItemUnavailableRefundMail(gate, deps).execute(context, {
        delivery: delivery('notifications.item-unavailable-refund-mail', eventNo),
        orderId: ORDER,
        refundId: id<'Refund'>(0x31),
      });

    it('tells the customer how many units went back, the amount and the order link', async () => {
      expect(await unavailableMail()).toEqual(ok({ code: 'order-mail.sent', sent: 1 }));
      const mail = sent[0]!;
      const page = markets.get(market.marketId).notifications?.customerOrderPage;
      expect(mail.to).toBe(CUSTOMER_EMAIL);
      expect(mail.subject).toBe('Part of your order is unavailable');
      expect(mail.text).toContain(`Order reference: ${REFERENCE}`);
      expect(mail.text).toContain('Items not supplied: 2');
      expect(mail.text).toMatch(code === 'AU' ? /Refunded: .*15\.00/ : /Refunded: .*1,500/);
      expect(mail.text).toContain(`${page}/${ORDER}`);
    });

    it('sends nothing for a refund that is gone, no order page or no address', async () => {
      refundNotice = Promise.resolve(err({ code: 'ordering.refund-not-found' as const }));
      expect(await unavailableMail()).toEqual(
        ok({ code: 'order-mail.skipped', reason: 'order.gone' }),
      );
      refundNotice = Promise.resolve(ok(refundOf(code)));
      addresses.set(ACCOUNT, null);
      expect(await unavailableMail()).toEqual(
        ok({ code: 'order-mail.skipped', reason: 'recipient.none' }),
      );
      addresses.set(ACCOUNT, CUSTOMER_EMAIL);
      deps = { ...deps, policy: { ...deps.policy, customerOrderUrl: () => null } };
      expect(await unavailableMail()).toEqual(
        ok({ code: 'order-mail.skipped', reason: 'link.unconfigured' }),
      );
      expect(sent).toEqual([]);
    });

    it('tells the customer about an admin refund, and about a cancelled order', async () => {
      refundNotice = Promise.resolve(
        ok({ ...refundOf(code), reason: 'damaged', requestedBy: 'admin' }),
      );
      expect(await unavailableMail()).toEqual(ok({ code: 'order-mail.sent', sent: 1 }));
      expect(sent[0]?.subject).toBe('Your refund');
      expect(sent[0]?.text).toContain('an item was damaged');
      expect(sent[0]?.text).toContain(`Order reference: ${REFERENCE}`);
      refundNotice = Promise.resolve(
        ok({ ...refundOf(code), reason: 'other', requestedBy: 'admin', cancelledByAdmin: true }),
      );
      expect(await unavailableMail(2)).toEqual(
        ok({ code: 'order-mail.skipped', reason: 'cancel.waiting-other-refunds' }),
      );
      // Fully refunded but another refund settled after this one: that delivery sends the mail.
      refundNotice = Promise.resolve(
        ok({
          ...refundOf(code),
          reason: 'other',
          requestedBy: 'admin',
          cancelledByAdmin: true,
          orderFullyRefunded: true,
          isLastSettled: false,
        }),
      );
      expect(await unavailableMail(4)).toEqual(
        ok({ code: 'order-mail.skipped', reason: 'cancel.waiting-other-refunds' }),
      );
      refundNotice = Promise.resolve(
        ok({
          ...refundOf(code),
          reason: 'other',
          requestedBy: 'admin',
          cancelledByAdmin: true,
          orderFullyRefunded: true,
        }),
      );
      expect(await unavailableMail(3)).toEqual(ok({ code: 'order-mail.sent', sent: 1 }));
      expect(sent[1]?.subject).toBe('Your order was cancelled');
      expect(sent[1]?.text).toMatch(code === 'AU' ? /Refunded: .*15\.00/ : /Refunded: .*1,500/);
    });

    it.each([
      [
        'seller-rejected',
        'seller',
        'A seller could not take part of your order',
        'could not fill part',
      ],
      [
        'acceptance-expired',
        'system',
        'Part of your order was cancelled',
        'did not answer in time',
      ],
      ['not-ready-in-time', 'system', 'Part of your order was cancelled', 'did not get its part'],
      // Part B2: a ready pickup the buyer did not collect in time.
      [
        'not-collected',
        'system',
        'Part of your order was cancelled',
        'was not collected from the shop in time',
      ],
      ['customer-cancelled', 'customer', 'You cancelled part of your order', 'As you asked'],
    ] as const)(
      'tells the customer in its own mail that a part was cancelled and refunded in full (%s)',
      async (reason, requestedBy, subject, words) => {
        refundNotice = Promise.resolve(ok({ ...refundOf(code), reason, requestedBy }));
        expect(await unavailableMail()).toEqual(ok({ code: 'order-mail.sent', sent: 1 }));
        expect(sent[0]?.subject).toBe(subject);
        expect(sent[0]?.text).toContain(words);
        expect(sent[0]?.text).toContain('Refunded in full:');
        expect(sent[0]?.text).toContain(`Order reference: ${REFERENCE}`);
        expect(sent[0]?.text).not.toMatch(/\{\w+\}/);
        // The buyer's mail carries no reason the seller typed and no store or card data.
        expect(sent[0]?.text).not.toContain('Reason:');
      },
    );

    it('sends the ready mail for every delivery method: collect for pickup, goes out for the rest', async () => {
      const readyMail = (sellerOrderId: string, eventNo = 1) =>
        new SendOrderReadyMail(gate, deps).execute(system, {
          delivery: delivery('notifications.order-ready-mail', eventNo),
          orderId: ORDER,
          sellerOrderId,
        });
      expect(await readyMail(String(id<'SellerOrder'>(0x21)))).toEqual(
        ok({ code: 'order-mail.sent', sent: 1 }),
      );
      expect(sent[0]?.to).toBe(CUSTOMER_EMAIL);
      expect(sent[0]?.subject).toBe('Your order is ready for pickup');
      expect(sent[0]?.text.replaceAll(ORDER, '')).not.toMatch(/\b\d{4}\b/);
      expect(sent[0]?.text).toContain(`Order reference: ${REFERENCE}`);
      notice = Promise.resolve(
        ok({
          ...NOTICE,
          sellerOrders: NOTICE.sellerOrders.map((s) => ({
            ...s,
            deliveryMethod: 'instant' as const,
          })),
        }),
      );
      // Every other delivery method is told too, in words for a delivered order (no collect, no code).
      expect(await readyMail(String(id<'SellerOrder'>(0x21)), 2)).toEqual(
        ok({ code: 'order-mail.sent', sent: 1 }),
      );
      expect(sent).toHaveLength(2);
      expect(sent[1]?.subject).toBe('Your order is ready');
      expect(sent[1]?.text).toContain('collect for your delivery');
      expect(sent[1]?.text).not.toContain('pickup code');
      expect(sent[1]?.text).toContain(`Order reference: ${REFERENCE}`);
    });

    it('throws a send failure back to the delivery and marks a repeat once', async () => {
      sendError = new MailSendError('mail.transport-unreachable');
      await expect(unavailableMail(1)).rejects.toThrow(MailSendError);
      expect(unitOfWork.handled.size).toBe(0);
      sendError = null;
      await unavailableMail(1);
      expect(await unavailableMail(1)).toEqual(ok({ code: 'order-mail.already-handled' }));
    });

    it('answers access denied when ordering refuses, and throws on an unexpected refusal', async () => {
      refundNotice = Promise.resolve(err({ code: 'access.denied' as const }));
      expect(await unavailableMail()).toEqual(err({ code: 'access.denied' }));
      refundNotice = Promise.resolve(err({ code: 'validation.failed' as const }));
      await expect(unavailableMail()).rejects.toThrow('the refund could not be read');
      expect(sent).toEqual([]);
      expect(unitOfWork.handled.size).toBe(0);
    });

    it('formats amounts from exact minor units, with no float rounding', () => {
      expect(mailAmount(money(900719925474099312n, 'AUD'), 'en-AU')).toContain(
        '9,007,199,254,740,993.12',
      );
      expect(mailAmount(money(7n, 'AUD'), 'en-AU')).toContain('0.07');
      expect(mailAmount(money(1500n, 'JPY'), 'en-AU')).toMatch(/1,500$/);
      // The same marks whatever language a Market opens with.
      expect(mailAmount(money(123456750n, 'AUD'), 'de-AU')).toBe('$1,234,567.50');
      expect(mailAmount(money(123456750n, 'EUR'), 'de-DE')).toBe('€1,234,567.50');
    });

    it('is for the system actor only', async () => {
      await expectSystemOnly(code, (context) => unavailableMail(1, context));
      expect(sent).toEqual([]);
    });
  });
});
