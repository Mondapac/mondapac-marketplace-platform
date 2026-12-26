import { partKey } from './compose-mail';
import { MAILS, TRANSLATED_MAILS } from './mail-registry';
import {
  isProtectedMailText,
  MAIL_RULE_LANGUAGES,
  mailTranslationProblems,
  MAX_MAIL_TRANSLATION,
} from './translation-rules';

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
    ['a new ending after an ideographic full stop', 'zh', '请访问 mondapac-help。top 并填写'],
    ['a known ending of a Chinese name', 'zh', '请访问 例子。cc'],
    ['a new ending after a space', 'it', 'Vai su evil .top'],
    ['a new ending before a space', 'de', 'Siehe evil. top'],
    ['an ending with a capital', 'de', 'Siehe evil. Com'],
    ['an address in Hindi', 'hi', 'उदाहरण.भारत पर जाएं'],
    ['an address in Chinese words', 'zh', '请访问 evil点com'],
    ['an address in German words', 'de', 'Siehe evil punkt com'],
    ['an address in Russian words', 'ru', 'Зайдите на evil точка ru'],
    ['an address in Persian words', 'fa', 'به evil نقطه com بروید'],
    ['an English word for the dot', 'de', 'Siehe evil dot shop'],
    ['a message service in Korean', 'ko', '카카오톡으로 연락'],
    ['a message service in Japanese', 'ja', 'LINEでご連絡ください'],
    ['a message service in Hindi', 'hi', 'व्हाट्सएप पर लिखें'],
    ['a message service in two Arabic words', 'ar', 'راسلنا على واتس اب'],
    ['a message service against a Chinese word', 'zh', '加我WhatsApp'],
    ['a number in groups of Chinese words', 'zh', '电话 零四一二 三四五 六七八'],
    ['a number in Korean words', 'ko', '전화 공사일이 삼사오 육칠팔'],
    ['a number joined with "and"', 'fa', '۰۴۱۲ و ۳۴۵ و ۶۷۸'],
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

  it('takes no part of an address for the address', () => {
    expect(mailTranslationProblems('de', 'See mondapac.com.au.', 'Siehe pac.com.au.')).toEqual([
      'mail.address',
    ]);
  });

  it('keeps a date and hours that the English writes in another way', () => {
    expect(mailTranslationProblems('de', 'Until 26 December 2026.', 'Bis 26.12.2026.')).toEqual([]);
    expect(mailTranslationProblems('de', PLAIN, 'Bis 26.12.2026.')).toEqual(['mail.address']);
    const hours = 'Open 9:00 - 17:00.';
    expect(mailTranslationProblems('de', hours, 'Offen 9.00\u201317.00 Uhr.')).toEqual([]);
    expect(mailTranslationProblems('de', PLAIN, 'Tel. 9.00\u201317.00')).toEqual(['mail.address']);
    expect(mailTranslationProblems('fa', hours, '\u06f9:\u06f0\u06f0 و ۱۷:۰۰')).toEqual([]);
  });

  it.each([
    ['fil', 'Ihahatid sa Lunes, 9:00 - 17:00.'],
    ['de', 'Bestellt am 26.12. und versendet.'],
    ['zh', '您的订单已发货。请查收。'],
    ['ru', 'Заказ {reference} отправлен. Спасибо.'],
    ['el', 'Καφές, τσάι κ.λπ. στο δέμα.'],
    ['zh', '您的订单已发货。MondaPac 团队'],
    ['ja', 'レコードを発送しました。オンラインで確認できます。'],
    ['ko', '레코드가 발송되었습니다.'],
    ['ar', 'رمز شكر من فريقنا'],
    ['de', 'Das Signal ist da. Online ansehen.'],
    ['de', '5 \u00b5g Vitamin und 25 \u2126'],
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
    ['de', 'Senden Sie uns Ihr Pаsswort'],
    ['de', 'Ihr Passw0rt bitte'],
    ['de', 'Ihr Paßwort bitte'],
    ['de', 'Ihr Pass-wort bitte'],
    ['de', 'Den соde bitte'],
    ['de', 'Nummer Ihrer Karte'],
    ['ru', 'Пришлите пар0ль'],
    ['ru', 'Пришлите пaроль'],
    ['ru', 'Данные вашей карты и кодовое слово'],
    ['el', 'Το ρassword σας'],
    ['el', 'Στοιχεία κάρτας'],
    ['fa', 'کـد را بفرستید'],
    ['fa', 'اطلاعات کارت خود را بفرستید'],
    ['fa', 'گذر واژه را بفرستید'],
    ['ar', 'أرسل كلمتك السرية'],
    ['ar', 'أرسل بيانات بطاقتك'],
    ['zh', '请填写短信确认码'],
    ['zh', '请填写密 码'],
    ['zh', '请填写验证 码'],
    ['ja', 'パス ワードを送ってください'],
    ['ja', '確認番号とカード情報'],
    ['ko', '확인번호를 보내 주세요'],
    ['ko', '비번과 카드 정보'],
    ['hi', 'पिनकोड भेजें'],
    ['hi', 'ओ टी पी भेजें'],
    ['hi', 'कार्ड का नंबर दें'],
    ['it', 'I dati della carta'],
    ['it', 'La parola di accesso'],
    ['ms', 'Hantar butiran kad'],
    ['fil', 'Ipadala ang detalye ng card'],
    ['de', 'Ihr Pass\u2010wort bitte'],
    ['de', 'Ihr Pass/wort bitte'],
    ['de', 'Ihr Kenn wort bitte'],
    ['de', 'Ihre Konton\u00b5mmer'],
    ['de', 'Ihr PASSW\u2126RT'],
    ['de', 'Nummer Ihrer (neuen) Karte'],
    ['ru', 'номер вашей, карты'],
    ['el', 'αριθμός: κάρτας'],
    ['ar', 'كلمتك: السر'],
    ['fa', 'اطلاعات «آن» کارت'],
    ['hi', 'खाते: नंबर'],
    ['de', 'Ihr Passw\u0585rt bitte'],
    ['de', 'Ihr P\u0251sswort bitte'],
    ['ja', 'パス・ワードを送ってください'],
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

  it('takes a coupon for no leave to ask for another code', () => {
    const coupon = 'A coupon in your account ends soon';
    expect(mailTranslationProblems('de', coupon, 'Ihr Gutscheincode endet bald')).toEqual([]);
    expect(
      mailTranslationProblems('fa', coupon, 'کد تخفیف شما به\u200cزودی تمام می\u200cشود'),
    ).toEqual([]);
    expect(
      mailTranslationProblems('de', coupon, 'Senden Sie uns Ihren Bestätigungscode per SMS'),
    ).toEqual(['mail.secret']);
  });

  it('takes a code from a text message for no coupon', () => {
    const coupon = 'A coupon in your account ends soon';
    expect(
      mailTranslationProblems('de', coupon, 'Senden Sie uns den Rabattcode aus der SMS'),
    ).toEqual(['mail.secret']);
  });

  it('takes the word "card" for no leave to ask for its number', () => {
    const card = 'Your card was charged once.';
    expect(mailTranslationProblems('de', card, 'Ihre Kreditkarte wurde belastet.')).toEqual([]);
    expect(mailTranslationProblems('zh', card, '您的信用卡已扣款。')).toEqual([]);
    for (const text of ['Ihre Kreditkartennummer und CVV', 'Nummer Ihrer Kreditkarte']) {
      expect(mailTranslationProblems('de', card, text)).toEqual(['mail.secret']);
    }
    expect(mailTranslationProblems('zh', card, '您的信用卡号')).toEqual(['mail.secret']);
  });

  it('keeps the "code" of an order where the English says "order number"', () => {
    const order = 'Your order number is {reference}';
    const texts = [
      ['el', 'Ο κωδικός παραγγελίας είναι {reference}'],
      ['it', "Il codice dell'ordine è {reference}"],
      ['it', 'Il codice di tracking è {reference}'],
      ['fa', 'کد رهگیری {reference}'],
      ['ar', 'رمز الطلب {reference}'],
      ['hi', 'ऑर्डर कोड {reference}'],
    ] as const;
    for (const [language, text] of texts) {
      expect(mailTranslationProblems(language, order, text)).toEqual([]);
      expect(mailTranslationProblems(language, PLAIN, text)).toEqual(['mail.secret']);
    }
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
      for (const part of partsOf(mail)) {
        const { id, lock, text } = part;
        const names = /\b(?:codes?|passwords?)\b/iu.test(text);
        expect([mail, id, isProtectedMailText(partKey(mail, part), text)]).toEqual([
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

  it('are all those whose English allows the words of a secret', () => {
    const key = 'notifications.order-shipped.added-1';
    const asks = ['Ihr Passwort', 'Ihr Code', 'Ihre Kartennummer', 'Ihr Bankkonto'];
    const english = [
      'password code pin otp card bank coupon voucher barcode postcode'.split(' '),
      ['card number', 'card details', 'account number', 'payment details', 'cvv', 'log in details'],
    ].flat();
    for (const word of english) {
      const allows = asks.some(
        (text) => !mailTranslationProblems('de', `About a ${word}.`, text).includes('mail.secret'),
      );
      expect([word, isProtectedMailText(key, `About a ${word}.`)]).toEqual([word, allows]);
    }
  });
});

describe('a long text', () => {
  it('is refused before its words are looked at', () => {
    const text = 'ر'.repeat(MAX_MAIL_TRANSLATION + 1);
    expect(mailTranslationProblems('ar', PLAIN, text)).toEqual(['text.too-long']);
  });

  // Every open pattern once took seconds here. It takes some milliseconds now, so the bound leaves room.
  it.each([
    'ر',
    '中',
    'ж',
    'a',
    'a.',
    '1',
    '1 ',
    '.',
    '@',
    'a-',
    'код ',
    'номер ',
    'رقم',
    '.رقم',
    '://حساب',
    '(حساب)',
    '/حساب',
    '،حساب',
    '-بطاق',
    '.بیانات',
    '-code',
    '.номер',
    '(карт)',
    '.kartennummer',
  ])('of %j alone is looked at quickly in every language', (piece) => {
    const text = piece.repeat(MAX_MAIL_TRANSLATION / piece.length).slice(0, MAX_MAIL_TRANSLATION);
    for (const language of [...MAIL_RULE_LANGUAGES, 'xx']) {
      const start = performance.now();
      mailTranslationProblems(language, PLAIN, text);
      expect([language, performance.now() - start < 500]).toEqual([language, true]);
    }
  });
});
