import { fill, isTranslated, renderTemplate, templateFor } from './message-templates';
import { sellerNewOrderMail } from './order-mail';

describe('message templates', () => {
  it('picks the exact locale, then its language, then English', () => {
    expect(templateFor('seller-new-order', 'en-AU')).toBe(templateFor('seller-new-order', 'en'));
    // A Market locale with no text of its own (ZZ is ja-JP) falls back to English.
    expect(templateFor('seller-new-order', 'ja-JP')).toBe(templateFor('seller-new-order', 'en'));
    expect(templateFor('seller-new-order', '')).toBe(templateFor('seller-new-order', 'en'));
    expect(templateFor('seller-new-order', 'constructor')).toBe(
      templateFor('seller-new-order', 'en'),
    );
    expect(templateFor('seller-new-order', '__proto__')).toBe(
      templateFor('seller-new-order', 'en'),
    );
  });

  it('fills a slot once: a value that holds a slot is not expanded again', () => {
    expect(fill('Hello {a} {b}', { a: '{b}', b: 'x' })).toBe('Hello {b} x');
    expect(fill('Hello {missing}', {})).toBe('Hello {missing}');
  });

  it('leaves no unfilled slot', () => {
    const mail = sellerNewOrderMail({ reference: 's1', lines: [] });
    expect(`${mail.subject}\n${mail.text}`).not.toMatch(/\{\w+\}/);
  });
});

describe('translated texts (language module phase 9)', () => {
  const ID = 'marketing-footer';
  const KEY = 'notifications.marketing-footer.body';
  const values = { senderName: 'S', unsubscribeUrl: 'https://s.test/u', contactEmail: 'c@s.test' };
  const FA = '--\n{senderName}\nلغو: {unsubscribeUrl}\nتماس: {contactEmail}';
  const english = renderTemplate(ID, 'en-AU', values);

  it('uses the translated text, filling the slots once', () => {
    const out = renderTemplate(
      ID,
      'en-AU',
      { ...values, senderName: '{contactEmail}' },
      {
        [KEY]: FA,
      },
    );
    expect(out.text).toBe('--\n{contactEmail}\nلغو: https://s.test/u\nتماس: c@s.test');
    expect(out.family).toBe('marketing');
    expect(isTranslated(ID, { [KEY]: FA })).toBe(true);
    const fullWidth = FA.replaceAll(': ', '：').replace('لغو', '退订：点击');
    expect(isTranslated(ID, { [KEY]: fullWidth })).toBe(true);
  });

  it.each([
    ['no texts', undefined],
    ['no entry for the template', { 'notifications.welcome.heading': 'x' }],
    ['a blank body', { [KEY]: '  ' }],
    ['no unsubscribe link', { [KEY]: FA.replace('{unsubscribeUrl}', '') }],
    ['a full stop after the link', { [KEY]: FA.replace('{unsubscribeUrl}', '{unsubscribeUrl}.') }],
    ['no separator line above the links', { [KEY]: FA.replace('--\n', '') }],
    ['the separator line under the links', { [KEY]: `${FA.replace('--\n', '')}\n--` }],
    ['a line separator in the label', { [KEY]: FA.replace('لغو', 'لغو\u2028x') }],
    ['the link without a label', { [KEY]: FA.replace('لغو: ', '') }],
    ['the link in a sentence', { [KEY]: FA.replace('\nتماس: ', ' ') }],
    ['no contact address', { [KEY]: FA.replace('{contactEmail}', '') }],
  ])('falls back to English with %s', (_name, translated) => {
    expect(renderTemplate(ID, 'en-AU', values, translated)).toEqual(english);
    expect(isTranslated(ID, translated)).toBe(false);
  });

  it('uses a body only with its subject, on one line', () => {
    const body = { 'notifications.seller-new-order.body': '{reference} {items}' };
    const order = { reference: 'r', items: 'i' };
    expect(renderTemplate('seller-new-order', 'en', order, body)).toEqual(
      renderTemplate('seller-new-order', 'en', order),
    );
    const subject = { 'notifications.seller-new-order.subject': 'A\r\nBcc: x@evil.example' };
    expect(renderTemplate('seller-new-order', 'en', order, { ...body, ...subject })).toMatchObject({
      subject: 'A Bcc: x@evil.example',
      text: 'r i',
    });
  });
});
