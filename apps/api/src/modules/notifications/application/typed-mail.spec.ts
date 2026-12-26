import { fingerprintOf } from '@mondapac/translation-kit';
import { followingDefaults } from '../../../../test/support/followed-texts';
import {
  NO_EDITED_TEXTS,
  type EditedMailTexts,
} from '../../../platform/mail/texts/mail-texts-in-force';
import {
  mailDefinition,
  TYPED_MAILS,
  type TypedMailId,
} from '../../../platform/mail/texts/mail-registry';
import {
  orderAcceptedMail,
  orderConfirmationMail,
  orderReadyMail,
  orderShippedMail,
} from './customer-order-mail';
import { messageOf, renderMail } from './typed-mail';

/** No text was edited. */
const edited = NO_EDITED_TEXTS;

describe('customer order mails', () => {
  it('has no mail with states, because renderMail asks for none', () => {
    for (const id of Object.keys(TYPED_MAILS) as TypedMailId[]) {
      if (id.startsWith('notifications.')) expect(mailDefinition(id).states).toBeUndefined();
    }
  });

  it('leaves no unfilled slot, and keeps text that looks like one inert', () => {
    const mails = [
      orderConfirmationMail({ edited, reference: 'o1', lines: [], orderUrl: 'https://s.test/o1' }),
      orderShippedMail({
        edited,
        reference: 'o1',
        carrier: 'AP',
        trackingRef: null,
        orderUrl: 'u',
      }),
      orderConfirmationMail({
        edited,
        reference: 'o1',
        lines: [],
        orderUrl: 'u',
        acceptance: 'accepted',
      }),
      orderConfirmationMail({
        edited,
        reference: 'o1',
        lines: [],
        orderUrl: 'u',
        acceptance: 'awaiting',
      }),
      orderAcceptedMail({ edited, reference: 'o1', orderUrl: 'u' }),
      orderReadyMail({ edited, reference: 'o1', orderUrl: 'u' }),
    ];
    for (const mail of mails) expect(`${mail.subject}\n${mail.text}`).not.toMatch(/\{\w+\}/);
    const odd = orderShippedMail({
      edited,
      reference: 'o1',
      carrier: '{orderId} $&',
      trackingRef: null,
      orderUrl: 'u',
    });
    expect(odd.text).toContain('Carrier: {orderId} $&');
  });

  it('keeps the shipped mail layout with and without a tracking number', () => {
    const base = {
      edited,
      reference: 'o1',
      carrier: 'Australia Post',
      orderUrl: 'https://s.test/o1',
    };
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
  const chosen = { language: 'fa', ...followingDefaults(FA) };

  it('writes the whole mail in the language, and names it to the transport', () => {
    const mail = renderMail(ID, values, chosen, edited);
    expect(mail.text).toBe(
      'تیتر\n\nخبر خوب: پذیرفته شد.\n\nمرجع سفارش: MP-1\n\nمی‌توانید لغو کنید.\n\nمشاهدهٔ سفارش (از شما خواسته می‌شود وارد شوید):\nhttps://s.test/o1\n',
    );
    expect(messageOf(mail, chosen)).toMatchObject({ mail: ID, family: 'order', language: 'fa' });
  });

  it.each(Object.keys(FA))('sends the whole mail in English without %s', (key) => {
    const english = renderMail(ID, values, undefined, edited);
    const missing = Object.fromEntries(Object.entries(FA).filter(([name]) => name !== key));
    for (const texts of [{ ...FA, [key]: ' \n ' }, missing]) {
      const mail = renderMail(ID, values, followingDefaults(texts), edited);
      expect(mail).toEqual(english);
      expect(messageOf(mail, chosen)).not.toHaveProperty('language');
    }
  });

  it('keeps every part on one line, so no line break reaches the mail header', () => {
    const texts = { ...FA, [`${ID}.subject`]: 'A\r\nBcc: x@evil.example' };
    const mail = renderMail(ID, values, followingDefaults(texts), edited);
    expect(mail.subject).toBe('A Bcc: x@evil.example');
  });

  it('does not expand a slot inside a value', () => {
    const mail = renderMail(ID, { reference: '{orderUrl}', orderUrl: 'U' }, undefined, edited);
    expect(mail.text).toContain('Order reference: {orderUrl}\n');
  });

  it('sends an edited mail in English until its translations follow the new words', () => {
    const own = TYPED_MAILS[ID];
    const parts = own.parts.map((part) =>
      part.id === 'heading' ? { ...part, text: 'Our heading' } : part,
    );
    const inForce: EditedMailTexts = { of: (mail) => (mail === ID ? { ...own, parts } : null) };
    const mail = renderMail(ID, values, chosen, inForce);
    const english = renderMail(ID, values, undefined, edited);
    expect(mail).toMatchObject({ family: 'order', translated: false, subject: english.subject });
    expect(mail.text).toBe(english.text.replace(/^.*\n/, 'Our heading\n'));
    expect(messageOf(mail, chosen)).not.toHaveProperty('language');
    const heading = { [`${ID}.heading`]: fingerprintOf('Our heading') };
    const followed = { ...chosen, follows: { ...chosen.follows, ...heading } };
    expect(renderMail(ID, values, followed, inForce)).toMatchObject({ translated: true });
    // The same translations no longer fit the default.
    expect(renderMail(ID, values, followed, edited)).toEqual(english);
    // A mail on its default keeps its translation.
    expect(renderMail(ID, values, chosen, { of: () => null }).translated).toBe(true);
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
    expect(renderMail(ID, values, followingDefaults({ ...FA, ...footer }), edited).translated).toBe(
      true,
    );
    expect(renderMail(ID, values, followingDefaults(FA), edited)).toEqual(
      renderMail(ID, values, undefined, edited),
    );
  });

  it('leaves out the row of a limit that the offer does not have, in every language', () => {
    expect(renderMail(ID, values, undefined, edited).text).toContain(
      'First order discount: 10%\nMaximum discount: $15.00\n\n',
    );
    const { text } = renderMail(ID, values, followingDefaults({ ...FA, ...footer }), edited);
    expect(text).toContain('متن discount: 10%\nمتن cap: $15.00\n\n');
    expect(text).not.toContain('متن minimum');
  });
});
