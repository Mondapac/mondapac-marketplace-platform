import { fill, renderTemplate, templateFor } from './message-templates';
import {
  orderAcceptedMail,
  orderConfirmationMail,
  orderReadyMail,
  orderShippedMail,
  sellerNewOrderMail,
} from './order-mail';

describe('message templates', () => {
  it('picks the exact locale, then its language, then English', () => {
    expect(templateFor('order-shipped', 'en-AU')).toBe(templateFor('order-shipped', 'en'));
    // A Market locale with no text of its own (ZZ is ja-JP) falls back to English.
    expect(templateFor('order-shipped', 'ja-JP')).toBe(templateFor('order-shipped', 'en'));
    expect(templateFor('order-shipped', '')).toBe(templateFor('order-shipped', 'en'));
    expect(templateFor('order-shipped', 'constructor')).toBe(templateFor('order-shipped', 'en'));
    expect(templateFor('order-shipped', '__proto__')).toBe(templateFor('order-shipped', 'en'));
  });

  it('fills a slot once: a value that holds a slot is not expanded again', () => {
    expect(fill('Hello {a} {b}', { a: '{b}', b: 'x' })).toBe('Hello {b} x');
    expect(fill('Hello {missing}', {})).toBe('Hello {missing}');
  });

  it('leaves no unfilled slot in any template', () => {
    const mails = [
      orderConfirmationMail({ reference: 'o1', lines: [], orderUrl: 'https://s.test/o1' }),
      sellerNewOrderMail({ reference: 's1', lines: [] }),
      orderShippedMail({ reference: 'o1', carrier: 'AP', trackingRef: null, orderUrl: 'u' }),
      orderConfirmationMail({ reference: 'o1', lines: [], orderUrl: 'u', acceptance: 'accepted' }),
      orderConfirmationMail({ reference: 'o1', lines: [], orderUrl: 'u', acceptance: 'awaiting' }),
      orderAcceptedMail({ reference: 'o1', orderUrl: 'u' }),
      orderReadyMail({ reference: 'o1', orderUrl: 'u' }),
    ];
    for (const mail of mails) expect(`${mail.subject}\n${mail.text}`).not.toMatch(/\{\w+\}/);
    // Seller text that looks like a slot or a replacement pattern stays inert.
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

describe('translated texts (language module phase 9)', () => {
  const values = { reference: 'MP-1', orderUrl: 'https://s.test/o1' };
  it('uses a translated body and subject together, filling the slots once', () => {
    const out = renderTemplate('order-accepted', 'en-AU', values, {
      'notifications.order-accepted.subject': 'S {reference}',
      'notifications.order-accepted.body': 'B {reference} {orderUrl}',
    });
    expect(out.subject).toBe('S MP-1');
    expect(out.text).toBe('B MP-1 https://s.test/o1');
    expect(out.family).toBe('order');
  });
  it.each([
    ['no texts', undefined],
    ['no entry for the template', { 'notifications.order-ready.body': 'x' }],
    ['a body without its subject', { 'notifications.order-accepted.body': 'x' }],
    [
      'a blank body',
      {
        'notifications.order-accepted.body': '  ',
        'notifications.order-accepted.subject': 'S',
      },
    ],
  ])('falls back to English with %s', (_name, translated) => {
    const out = renderTemplate('order-accepted', 'en-AU', values, translated);
    expect(out.text).toBe(renderTemplate('order-accepted', 'en-AU', values).text);
  });
  it('keeps a translated subject on one line', () => {
    const out = renderTemplate('order-accepted', 'en', values, {
      'notifications.order-accepted.subject': 'A\r\nBcc: x@evil.example',
      'notifications.order-accepted.body': 'B',
    });
    expect(out.subject).toBe('A Bcc: x@evil.example');
  });
  it('does not expand a slot inside a translated value', () => {
    const out = renderTemplate(
      'order-accepted',
      'en',
      { reference: '{orderUrl}', orderUrl: 'U' },
      {
        'notifications.order-accepted.subject': 'S',
        'notifications.order-accepted.body': '{reference}',
      },
    );
    expect(out.text).toBe('{orderUrl}');
  });
});
