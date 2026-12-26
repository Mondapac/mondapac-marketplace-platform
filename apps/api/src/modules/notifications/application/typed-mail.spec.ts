import { TYPED_MAILS } from '../../../platform/mail/texts/mail-registry';
import {
  orderAcceptedMail,
  orderConfirmationMail,
  orderReadyMail,
  orderShippedMail,
} from './customer-order-mail';
import { messageOf, renderMail } from './typed-mail';

describe('customer order mails', () => {
  it('leaves no unfilled slot, and keeps text that looks like one inert', () => {
    const mails = [
      orderConfirmationMail({ reference: 'o1', lines: [], orderUrl: 'https://s.test/o1' }),
      orderShippedMail({ reference: 'o1', carrier: 'AP', trackingRef: null, orderUrl: 'u' }),
      orderConfirmationMail({ reference: 'o1', lines: [], orderUrl: 'u', acceptance: 'accepted' }),
      orderConfirmationMail({ reference: 'o1', lines: [], orderUrl: 'u', acceptance: 'awaiting' }),
      orderAcceptedMail({ reference: 'o1', orderUrl: 'u' }),
      orderReadyMail({ reference: 'o1', orderUrl: 'u' }),
    ];
    for (const mail of mails) expect(`${mail.subject}\n${mail.text}`).not.toMatch(/\{\w+\}/);
    const odd = orderShippedMail({
      reference: 'o1',
      carrier: '{orderId} $&',
      trackingRef: null,
      orderUrl: 'u',
    });
    expect(odd.text).toContain('Carrier: {orderId} $&');
  });

  it('keeps the shipped mail layout with and without a tracking number', () => {
    const base = { reference: 'o1', carrier: 'Australia Post', orderUrl: 'https://s.test/o1' };
    expect(orderShippedMail({ ...base, trackingRef: 'AP1' }).text).toBe(
      [
        'Shipped',
        '',
        'Good news: a seller has shipped part of your order.',
        '',
        'Order reference: o1',
        'Carrier: Australia Post',
        'Tracking number: AP1',
        '',
        'View your order (you will be asked to sign in):',
        'https://s.test/o1',
        '',
      ].join('\n'),
    );
    expect(
      orderShippedMail({ ...base, trackingRef: null, trackingUrl: 'https://t.example/x' }).text,
    ).toContain(
      'Carrier: Australia Post\nTrack your delivery: https://t.example/x\n\nView your order',
    );
    expect(orderShippedMail({ ...base, trackingRef: null }).text).toContain(
      'Carrier: Australia Post\n\nView your order',
    );
  });
});

describe('translated parts', () => {
  const ID = 'notifications.order-accepted';
  const values = { reference: 'MP-1', orderUrl: 'https://s.test/o1' };
  const FA = {
    [`${ID}.subject`]: 'موضوع',
    [`${ID}.heading`]: 'تیتر',
    [`${ID}.opening`]: 'خبر خوب: پذیرفته شد.',
    [`${ID}.reference`]: 'مرجع سفارش',
    [`${ID}.cancel-until`]: 'می‌توانید لغو کنید.',
    [`${ID}.button`]: 'مشاهدهٔ سفارش',
    [`${ID}.button-note`]: 'از شما خواسته می‌شود وارد شوید',
  };
  const chosen = { language: 'fa', messages: FA };

  it('writes the whole mail in the language, and names it to the transport', () => {
    const mail = renderMail(ID, values, FA);
    expect(mail.text).toBe(
      'تیتر\n\nخبر خوب: پذیرفته شد.\n\nمرجع سفارش: MP-1\n\nمی‌توانید لغو کنید.\n\nمشاهدهٔ سفارش (از شما خواسته می‌شود وارد شوید):\nhttps://s.test/o1\n',
    );
    expect(messageOf(mail, chosen)).toMatchObject({ mail: ID, family: 'order', language: 'fa' });
  });

  it.each(Object.keys(FA))('sends the whole mail in English without %s', (key) => {
    const english = renderMail(ID, values);
    const missing = Object.fromEntries(Object.entries(FA).filter(([name]) => name !== key));
    for (const texts of [{ ...FA, [key]: ' \n ' }, missing]) {
      const mail = renderMail(ID, values, texts);
      expect(mail).toEqual(english);
      expect(messageOf(mail, chosen)).not.toHaveProperty('language');
    }
  });

  it('keeps every part on one line, so no line break reaches the mail header', () => {
    const mail = renderMail(ID, values, { ...FA, [`${ID}.subject`]: 'A\r\nBcc: x@evil.example' });
    expect(mail.subject).toBe('A Bcc: x@evil.example');
  });

  it('does not expand a slot inside a value', () => {
    const mail = renderMail(ID, { reference: '{orderUrl}', orderUrl: 'U' });
    expect(mail.text).toContain('Order reference: {orderUrl}\n');
  });
});

describe('a translated marketing mail', () => {
  const ID = 'notifications.welcome-offer';
  const values = { discount: '10%', cap: '$15.00', shopUrl: 'https://s.test/' };
  const FA = Object.fromEntries(
    TYPED_MAILS[ID].parts.map((part) => [`${ID}.${part.id}`, `متن ${part.id}`]),
  );
  const footer = {
    'notifications.marketing-footer.body':
      '--\n{senderName}\nلغو: {unsubscribeUrl}\nتماس: {contactEmail}',
  };

  it('needs its footer in the language too', () => {
    expect(renderMail(ID, values, { ...FA, ...footer }).translated).toBe(true);
    expect(renderMail(ID, values, FA)).toEqual(renderMail(ID, values));
  });

  it('leaves out the row of a limit that the offer does not have, in every language', () => {
    expect(renderMail(ID, values).text).toContain(
      'First order discount: 10%\nMaximum discount: $15.00\n\n',
    );
    const { text } = renderMail(ID, values, { ...FA, ...footer });
    expect(text).toContain('متن discount: 10%\nمتن cap: $15.00\n\n');
    expect(text).not.toContain('متن minimum');
  });
});
