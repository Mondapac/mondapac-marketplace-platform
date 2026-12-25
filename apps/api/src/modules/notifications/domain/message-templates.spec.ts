import { fill, renderTemplate, templateFor } from './message-templates';
import { sellerNewOrderMail } from './order-mail';

describe('message templates', () => {
  it('picks the exact locale, then its language, then English', () => {
    expect(templateFor('win-back', 'en-AU')).toBe(templateFor('win-back', 'en'));
    // A Market locale with no text of its own (ZZ is ja-JP) falls back to English.
    expect(templateFor('win-back', 'ja-JP')).toBe(templateFor('win-back', 'en'));
    expect(templateFor('win-back', '')).toBe(templateFor('win-back', 'en'));
    expect(templateFor('win-back', 'constructor')).toBe(templateFor('win-back', 'en'));
    expect(templateFor('win-back', '__proto__')).toBe(templateFor('win-back', 'en'));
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
  const values = { shopUrl: 'https://s.test/' };
  it('uses a translated body and subject together, filling the slots once', () => {
    const out = renderTemplate('welcome', 'en-AU', values, {
      'notifications.welcome.subject': 'S',
      'notifications.welcome.body': 'B {shopUrl}',
    });
    expect(out.subject).toBe('S');
    expect(out.text).toBe('B https://s.test/');
    expect(out.family).toBe('marketing');
  });
  it.each([
    ['no texts', undefined],
    ['no entry for the template', { 'notifications.welcome-offer.body': 'x' }],
    ['a body without its subject', { 'notifications.welcome.body': 'x' }],
    [
      'a blank body',
      {
        'notifications.welcome.body': '  ',
        'notifications.welcome.subject': 'S',
      },
    ],
  ])('falls back to English with %s', (_name, translated) => {
    const out = renderTemplate('welcome', 'en-AU', values, translated);
    expect(out.text).toBe(renderTemplate('welcome', 'en-AU', values).text);
  });
  it('keeps a translated subject on one line', () => {
    const out = renderTemplate('welcome', 'en', values, {
      'notifications.welcome.subject': 'A\r\nBcc: x@evil.example',
      'notifications.welcome.body': 'B',
    });
    expect(out.subject).toBe('A Bcc: x@evil.example');
  });
  it('does not expand a slot inside a translated value', () => {
    const out = renderTemplate(
      'welcome',
      'en',
      { shopUrl: '{other}', other: 'U' },
      {
        'notifications.welcome.subject': 'S',
        'notifications.welcome.body': '{shopUrl}',
      },
    );
    expect(out.text).toBe('{other}');
  });
});
