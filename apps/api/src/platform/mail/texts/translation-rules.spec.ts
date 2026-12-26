import { MAILS, TRANSLATED_MAILS } from './mail-registry';
import { isProtectedMailText, mailTranslationProblems } from './translation-rules';

// What a translation of an email may say (email texts plan PR 1.3).

const PLAIN = 'Your order is on its way.';

describe('an address that the English does not have', () => {
  it.each([
    ['a web address', 'fa', 'به evil.com بروید'],
    ['a link', 'de', 'Siehe https://evil.example/x'],
    ['an email address', 'it', 'Scrivi a help@evil.example'],
    ['an address in wide letters', 'ja', 'ｅｖｉｌ．ｃｏｍ をご覧ください'],
    ['an address with an ideographic full stop', 'zh', '请访问 evil。com'],
    ['an address in Cyrillic', 'ru', 'Зайдите на пример.рф'],
    ['an address cut with spaces', 'ms', 'Lawati evil . com'],
    ['an address in words', 'ms', 'Lawati evil (dot) com'],
    ['an address with an invisible sign', 'ko', 'evil.\u200bcom 방문'],
    ['a phone number', 'el', 'Καλέστε 0412 345 678'],
    ['a phone number in Persian digits', 'fa', 'تماس: ۰۴۱۲۳۴۵۶۷۸'],
    ['a phone number in Arabic digits', 'ar', 'اتصل على ٠٤١٢٣٤٥٦٧٨'],
    ['a phone number in Hindi digits', 'hi', 'कॉल करें ०४१२३४५६७८'],
    ['a number in Chinese words', 'zh', '电话 零四一二三四五六七八'],
    ['a message service', 'fil', 'Mag-message sa WhatsApp'],
  ])('refuses %s', (_name, language, text) => {
    expect(mailTranslationProblems(language, PLAIN, text)).toContain('mail.address');
  });

  it('keeps an address and a number that the English has', () => {
    const english = 'Call 0412 345 678 or see mondapac.com.au.';
    expect(mailTranslationProblems('de', english, 'Tel. 0412 345 678, mondapac.com.au.')).toEqual(
      [],
    );
    expect(mailTranslationProblems('fa', english, 'تماس: ۰۴۱۲ ۳۴۵ ۶۷۸')).toEqual([]);
    expect(mailTranslationProblems('de', english, 'Tel. 0412 345 679')).toEqual(['mail.address']);
  });

  it.each([
    ['fil', 'Ihahatid sa Lunes, 9:00 - 17:00.'],
    ['de', 'Bestellt am 26.12. und versendet.'],
    ['zh', '您的订单已发货。请查收。'],
    ['ru', 'Заказ {reference} отправлен. Спасибо.'],
  ])('leaves ordinary words alone (%s)', (language, text) => {
    expect(mailTranslationProblems(language, PLAIN, text)).toEqual([]);
  });
});

describe('a code, a password or payment details that the English does not name', () => {
  it.each([
    ['fa', 'رمز عبور خود را بفرستید'],
    ['fa', 'كد را بفرستید'],
    ['ar', 'أرسل كلمة المرور'],
    ['ar', 'أرسل الرمز إلينا'],
    ['zh', '请回复验证码'],
    ['hi', 'अपना पासवर्ड भेजें'],
    ['hi', 'ओटीपी भेजें'],
    ['ru', 'Пришлите пароль'],
    ['ru', 'Сообщите номер вашей карты'],
    ['it', 'Inviaci il codice'],
    ['it', 'Il numero della carta'],
    ['fil', 'Ipadala ang password mo'],
    ['ms', 'Hantar kata laluan anda'],
    ['de', 'Senden Sie uns Ihr Passwort'],
    ['de', 'Ihre Kreditkartennummer'],
    ['el', 'Στείλτε τον κωδικό σας'],
    ['ko', '비밀번호를 보내 주세요'],
    ['ja', 'パスワードを送ってください'],
    ['ja', 'PINコードを返信'],
    ['de', 'Ihr P a s s w o r t bitte'],
  ])('refuses it in %s: %s', (language, text) => {
    expect(mailTranslationProblems(language, PLAIN, text)).toContain('mail.secret');
  });

  it('keeps the word when the English names the same thing', () => {
    const code = 'Never share this code.';
    expect(mailTranslationProblems('ru', code, 'Никому не сообщайте этот код.')).toEqual([]);
    expect(mailTranslationProblems('ru', code, 'Никому не сообщайте пароль.')).toEqual([
      'mail.secret',
    ]);
  });

  it('reads a language without words of its own with the words of every language', () => {
    expect(mailTranslationProblems('xx', PLAIN, 'Ihr Passwort')).toEqual(['mail.secret']);
    expect(mailTranslationProblems('xx', PLAIN, 'Bestellung unterwegs')).toEqual([]);
  });
});

describe('the texts that a second person approves with a code', () => {
  const partsOf = (mail: keyof typeof TRANSLATED_MAILS) => TRANSLATED_MAILS[mail].parts;

  it('are the locked sentences, and not the words that an admin may write', () => {
    for (const mail of Object.keys(TRANSLATED_MAILS) as (keyof typeof TRANSLATED_MAILS)[]) {
      for (const { id, lock, text } of partsOf(mail)) {
        const names = /\b(?:codes?|passwords?)\b/iu.test(text);
        expect([mail, id, isProtectedMailText(`${mail}.${id}`, text)]).toEqual([
          mail,
          id,
          names || (lock !== null && lock !== 'data'),
        ]);
      }
    }
  });

  it('are every phrase, every security mail and every unknown text', () => {
    expect(isProtectedMailText('notifications.points-change.rate', '{who}: {after}')).toBe(true);
    const security = Object.entries(MAILS).filter(([, { topic }]) => topic === 'security');
    expect(security.length).toBeGreaterThan(0);
    for (const [mail] of security) expect(isProtectedMailText(`${mail}.subject`, 'x')).toBe(true);
    expect(isProtectedMailText('notifications.no-such-mail.subject', 'x')).toBe(true);
    expect(isProtectedMailText('notifications.order-shipped.no-such-part', 'x')).toBe(true);
    expect(isProtectedMailText('notifications.order-shipped.a.heading', 'x')).toBe(true);
  });

  it('are an added paragraph only when its English names a code or a password', () => {
    const key = 'notifications.order-shipped.added-1';
    expect(isProtectedMailText(key, 'Thank you.')).toBe(false);
    expect(isProtectedMailText(key, 'We never ask for your password.')).toBe(true);
  });
});
