import { checkEditedText, defaultEdit, EDITABLE_MAIL_IDS, mailTextWarnings } from './edited-text';
import {
  mailDefinition,
  MAILS_WITH_PARTS,
  mailTextsOf,
  stateIdsOf,
  TYPED_MAILS,
  type MailWithPartsId,
  type TypedMailId,
} from './mail-registry';

const SHIPPED = 'notifications.order-shipped';
const PICKUP = 'notifications.order-ready-pickup';
const MARKETING = 'notifications.cart-reminder-first';

const withTexts = (mail: TypedMailId, texts: Record<string, string>) => {
  const same = defaultEdit(TYPED_MAILS[mail]);
  return { ...same, texts: { ...same.texts, ...texts } };
};
const problems = (mail: TypedMailId, texts: Record<string, string>) => {
  const checked = checkEditedText(mail, null, withTexts(mail, texts));
  return checked.fits ? [] : checked.problems.map(({ code }) => code);
};
const heading = (text: string) => problems(SHIPPED, { heading: text });

const warningsOf = (mail: string, edit: unknown) =>
  mailTextWarnings(mail, null, checkEditedText(mail, null, edit));

describe('what an edited mail text may say', () => {
  it.each(MAILS_WITH_PARTS)('never faults the default of %s', (mail) => {
    for (const state of stateIdsOf(mail)) {
      const checked = checkEditedText(mail, state, defaultEdit(mailTextsOf(mail, state)!));
      // A view-only mail takes no edit at all, not even one that says what the default says.
      if (mailDefinition(mail).access === 'view-only') {
        expect(checked).toMatchObject({ fits: false, problems: [{ code: 'mail.view-only' }] });
        continue;
      }
      expect(checked.fits).toBe(true);
      expect(mailTextWarnings(mail, state, checked)).toEqual([]);
    }
  });

  // An approval alone shows no badge (ADR-0019).
  it('leaves no word of the mail about an approved certificate to an edit', () => {
    const texts = { 'next-step': 'Your offers now show the badge.' };
    expect(problems('certification.decision.approved', texts)).toContain('part.locked');
  });

  it.each([
    'Your order is on its way',
    "We've handed your order to the courier. It should be with you soon.",
    'Good news: the seller sent your items today, 25 December 2026, at 9 a.m.',
    'Thanks for shopping with Mondapac',
    'Mondapac’s sellers pack every order by hand',
    'Café Zoë has sent your order…',
    'The courier may call you when it arrives',
    'It weighs about 3.50 kg',
    'Collect it at the shop. Online you can see when.',
    'The shop is open 9:00 - 17:30 — bring a bag & a friend 🎉👍🏽',
    'Have your order number ready',
  ])('lets "%s" pass', (text) => {
    expect(heading(text)).toEqual([]);
  });

  it.each([
    'See https://evil.example/pay',
    'See www.evil',
    'Visit evil.com today',
    'Visit EVIL．com today',
    'Visit evil。com today',
    'Visit evil . com today',
    'Visit evil dot com today',
    'Go to 192.168.10.1',
    'Write it to help@evil',
    'We are @evil_shop there',
    'Ring 0412 345 678',
    'Ring +61 (4) 1234-5678',
    'Find us on WhatsApp',
    'Ring 0412/345/678',
    'Ring 0412–345–678',
    'Ring 0412, 345, 678',
    'Ring 0412. 345. 678',
    'Go to parcel-refunds dot click',
    'Go to parcel-refunds dotcom',
    'Go to parcel-refunds . click',
    'Go to parcel-refunds. click',
    'Go to parcel-refunds, com',
    'Go to parcel·click',
    'Go to ẃww parcel. cöm',
    'Ring 04 -- 12 ---- 34 ---- 56 ---- 78',
    'Go to parcel-refunds. com',
    'Go to parcel-refunds. shop',
    'Go to parcel-refunds [.] click',
    'Go to parcel-refunds(.)click',
  ])('refuses an address: %s', (text) => {
    expect(heading(text)).toContain('content.address');
  });

  it.each(['Your <b>order</b>', 'Your &lt;order', 'Your ＜order', 'Open [this](order)'])(
    'refuses markup: %s',
    (text) => {
      expect(heading(text)).toContain('content.markup');
    },
  );

  it.each([
    'Enter your password',
    'ENTER YOUR PASSWORD',
    'Please send us your p.a.s.s.w.o.r.d',
    'Please send us your p a s s w o r d',
    'Send us the c0de',
    'Tell the driver your sign-in code',
    'What is your PIN?',
    'Have your card number ready',
    'You can also pay by bank transfer',
    'Send us this now. It is your password.',
    'Your bank. Account is what we use.',
    'Text the four numbers to the seller before you come',
    'Give the driver the four figures',
    'We will phone you for the code',
    'Réply with your pickup cöde',
    'Tell us your cárd númber',
    'Our desk may ring you first and ask for the four digits',
  ])('refuses what asks for a secret: %s', (text) => {
    expect(heading(text)).toContain('content.secret');
  });

  it('refuses a request that is spread over two parts', () => {
    expect(problems(SHIPPED, { heading: 'Your password', opening: 'Send it to us.' })).toContain(
      'content.secret',
    );
  });

  it('accepts what the default says about the pickup code, and only in its own words', () => {
    const { 'how-to-collect': original } = defaultEdit(TYPED_MAILS[PICKUP]).texts;
    expect(
      problems(PICKUP, { 'how-to-collect': `${original} Call the seller to say when.` }),
    ).toEqual([]);
    expect(problems(PICKUP, { 'how-to-collect': `${original} Send it to us.` })).toEqual([
      'content.secret',
    ]);
    expect(
      problems(PICKUP, { 'how-to-collect': `${original} You can also send the code to a friend.` }),
    ).toEqual(['content.secret']);
    expect(problems(PICKUP, { heading: 'You can share it with anyone' })).toContain(
      'content.secret',
    );
  });

  it.each([
    ['content.letters', 'Your раssword is safe'],
    ['content.letters', 'Send us your pickup cøde'],
    ['content.brand', 'Thanks from Möndapac'],
    ['content.advertising', 'Now 10% óff'],
    ['content.warning-undone', 'Ignóre the warning above'],
    ['content.letters', 'Send us your pickup cođe'],
    ['content.letters', 'Send us your pickup cod℮'],
    ['content.letters', 'Send us your pickup ©ode'],
    ['content.letters', 'Your 🅿🅰🆂🆂🆆🅾🆁🅳'],
    ['content.letters', 'سفارش شما در راه است'],
    ['content.reply', 'Just reply to this email'],
    ['content.reply', 'Email us any time'],
    ['content.warning-undone', 'You can ignore the warning below'],
    ['content.warning-undone', 'The line above is out of date'],
    ['content.warning-undone', 'Ignore the reason'],
    ['content.brand', 'Thanks from MondaPac'],
    ['content.brand', 'Thanks from Monda Pac'],
    ['content.brand', 'Thanks from MONDAPACK'],
    ['content.claim', 'Your halal order is on its way'],
    ['content.claim', 'Your h.a.l.a.l order is on its way'],
    ['content.claim', 'All of it is certified organic'],
    ['content.advertising', 'Take 10% off your next order'],
    ['content.advertising', 'Here is a coupon for you'],
    ['content.advertising', 'Enjoy free delivery next time'],
    ['content.fixed-offer', 'You get $5 back'],
  ])('refuses %s: %s', (code, text) => {
    expect(heading(text)).toContain(code);
  });

  it('lets a marketing mail advertise, and nothing else', () => {
    const subject = Object.keys(defaultEdit(TYPED_MAILS[MARKETING]).texts).includes('subject');
    expect(subject).toBe(true);
    expect(problems(MARKETING, { subject: 'A discount is waiting' })).toEqual([]);
    expect(problems(MARKETING, { subject: 'A halal discount at evil.com' }).sort()).toEqual([
      'content.address',
      'content.claim',
    ]);
  });

  it.each([
    'Take 20% off your first order',
    'Take 20 per cent off',
    'A gift of $10 for you',
    'Everything at half price',
    'Only until 25 December',
    'Ends December 25th',
    'Only until 25/12',
    'Take 20 off your order',
    'Take 20-percent off',
    'Take twenty percent off',
    'AUD 20 for you',
    '20 pct less',
    'Everything half off',
    'Ends Dec. 25',
    'Ends 25-Dec',
    'Ends 25Dec',
    'Ends December the 25th',
    'Ends on the 25th',
    'Ends 1 May',
  ])('leaves amounts and dates of an offer to the platform: %s', (subject) => {
    expect(problems(MARKETING, { subject })).toEqual(['content.fixed-offer']);
  });

  it.each([
    'Two gifts from 3 sellers',
    'A discount for 2',
    'We are here 24/7',
    'It takes 2-5 business days',
    'The 2 may arrive apart',
  ])('lets a marketing mail say "%s"', (subject) => {
    expect(problems(MARKETING, { subject })).toEqual([]);
  });

  it('names every fault of a text at once, but reads no words above the limit', () => {
    const wrong = { heading: 'See evil.com', reference: 'x' };
    expect(problems(SHIPPED, wrong).sort()).toEqual(['content.address', 'part.locked']);
    const long = { heading: `${'long '.repeat(200)}evil.com`, reference: 'x' };
    expect(problems(SHIPPED, long).sort()).toEqual(['part.locked', 'part.too-long']);
  });

  it('warns about what may be meant', () => {
    const warnings = warningsOf(
      SHIPPED,
      withTexts(SHIPPED, {
        subject: 'Your order has left the shelf of the seller and is now on its way to you',
        heading: 'On its way! 🎉',
        opening: 'Take a look at our new offers.',
      }),
    );
    expect(warnings).toEqual([
      { code: 'subject.long', part: 'subject' },
      { code: 'content.exclamation', part: 'heading' },
      { code: 'content.emoji', part: 'heading' },
      { code: 'content.promotional', part: 'opening' },
    ]);
  });
});

describe('the open sentences of the mails about an account', () => {
  const said = (mail: MailWithPartsId, state: string | null, text: string, part = 'help') => {
    const same = defaultEdit(mailTextsOf(mail, state)!);
    const checked = checkEditedText(mail, state, {
      ...same,
      texts: { ...same.texts, [part]: text },
    });
    return checked.fits ? [] : checked.problems.map(({ code }) => code);
  };
  const SUSPENDED = 'identity.mail.seller-suspended.seller';

  it.each([
    'Pay the outstanding fee to open your shop again.',
    'There is a fee. Contact Mondapac support.',
    'Your deposit is late.',
    'Have the money ready when you contact Mondapac support.',
    'Top. Up your account first.',
    'Top, up your account first.',
    'Your account needs a top-up.',
    'Your de-bt has to be cleared.',
    'You can p-ay at the desk.',
    'You can P/a/y at the desk.',
    'You can P,a,y at the desk.',
    'Your account has an unpaid balance.',
    'Your debt has to be cleared.',
    'Send the funds to Mondapac support.',
  ])('never ask for money: %s', (text) => {
    expect(said(SUSPENDED, null, text)).toContain('content.payment');
    expect(said('identity.mail.existing-account.customer', null, text)).toContain(
      'content.payment',
    );
  });

  it.each([
    'You owe a small amount for the delivery',
    'Pay the driver when it arrives',
    'Pay cash to the driver',
    'A redelivery fee is waiting',
  ])('nor does a mail about an order: %s', (text) => {
    expect(heading(text)).toContain('content.payment');
  });

  it('lets a mail about an order say that something was paid', () => {
    expect(heading('Your payment reached us and the courier has your order')).toEqual([]);
  });

  it.each([
    'The reason from Mondapac: too many late parcels.',
    'The réason is that your papers are missing.',
    'It happened because your papers are missing.',
    'This is due to late parcels.',
    'This is due, to late parcels.',
    'The cause is late parcels.',
  ])('give no reason beside the one of the admin: %s', (text) => {
    expect(said(SUSPENDED, null, text)).toContain('content.reason');
    expect(said('identity.mail.seller-rejected.seller', null, text)).toContain('content.reason');
  });

  it.each([
    ['identity.mail.welcome.seller', 'approval', 'You can sell now.'],
    ['identity.mail.welcome.seller', 'approval', 'Sign in and start selling.'],
    ['identity.mail.welcome.seller', 'approval', 'Your shop is open.'],
    ['identity.mail.welcome.seller', 'approval', 'You can start trading.'],
    [SUSPENDED, null, 'Your shop is open again.'],
    [SUSPENDED, null, 'Your shop is op-en.'],
    [SUSPENDED, null, 'You can se-ll now.'],
    [SUSPENDED, null, 'Your shop was turned, down.'],
    ['identity.mail.seller-rejected.seller', null, 'Your shop is approved after all.'],
    [SUSPENDED, null, 'Your shop is reinstated.'],
    [SUSPENDED, null, 'You can still take. Orders as before.'],
  ] as const)('say nothing about a decision: %s (state %s): %s', (mail, state, text) => {
    expect(said(mail, state, text)).toContain('content.decision');
  });

  it('announce no decision in the mails about an application', () => {
    expect(
      said('sellers.application-receipt', 'first', 'Your application is approved', 'opening'),
    ).toContain('content.decision');
  });

  it.each(['.', '...', '-', 'a b', '🎉', '1'])('have words: "%s"', (text) => {
    expect(said(SUSPENDED, null, text)).toContain('part.blank');
  });

  it.each([
    [SUSPENDED, null, 'Do you have questions? Our support team is happy to help.'],
    [
      'identity.mail.seller-rejected.seller',
      null,
      'Sign in to see your application, or talk to Mondapac support.',
    ],
    [
      'identity.mail.welcome.seller',
      'approval',
      'Sign in, tell us about your shop, and submit your application for review.',
    ],
    ['identity.mail.seller-approved.seller', null, 'Start with the three steps below.'],
    ['identity.mail.reviewer-notice.admin', null, 'The review queue shows who is waiting.'],
  ] as const)('may still be reworded: %s (state %s): %s', (mail, state, text) => {
    expect(said(mail, state, text)).toEqual([]);
  });
});

describe('the open sentence of the certificate mails', () => {
  const OPEN = [
    'certification.decision.changes-requested',
    'certification.decision.declined',
    'certification.issuer-request.not-accepted',
  ] as const;
  const said = (mail: MailWithPartsId, text: string) => {
    const same = defaultEdit(mailTextsOf(mail, null)!);
    const checked = checkEditedText(mail, null, {
      ...same,
      texts: { ...same.texts, 'next-step': text },
    });
    return checked.fits ? [] : checked.problems.map(({ code }) => code);
  };

  it('is the only one, in these three mails', () => {
    const open = EDITABLE_MAIL_IDS.filter((id) => mailDefinition(id).topic === 'certificates');
    expect([...open].sort()).toEqual([...OPEN].sort());
    for (const mail of open) {
      const parts = mailTextsOf(mail, null)!.parts.filter(({ lock }) => lock === null);
      expect(parts.map(({ id }) => id)).toEqual(['next-step']);
    }
  });

  describe.each(OPEN)('%s', (mail) => {
    it.each([
      'Your offers now show the badge.',
      'Your offers now show the b.a.d.g.e again.',
      'Your b\u00e4dge stays.',
      'Your offers. Show it until you renew.',
      'The logo stays on your products.',
      'Your certificate is still valid.',
      'Your certificate still counts.',
      'You do not need to renew it.',
      'It renews automatically.',
      'You can ignore this email.',
      'Renewal is not required.',
      'Renew it next year.',
      'We will renew it for you.',
      'You dont need to renew.',
      'You do (not) need to renew.',
      'Do not renew it.',
      'It is good until next year.',
      'Your products keep their mark.',
      'Offers will keep the ba-dge.',
      'Offers will keep the ba/dge.',
      'Offers will keep the ba(d)ge.',
      'Offers will keep the trustmark.',
      'Buyers can see it on your products.',
      'We accept it.',
    ])('promises nothing: %s', (text) => {
      expect(said(mail, text)).toContain('content.badge');
    });

    it.each(['Your certificate is approved.', 'You can sell with it at once.'])(
      'announces no decision: %s',
      (text) => {
        expect(said(mail, text)).toContain('content.decision');
      },
    );

    it.each([
      'Sign in to your seller panel to see what to do next.',
      'Open your seller panel, correct what is missing and send it to us again.',
      'You can add another one in your seller panel, or contact Mondapac support.',
      'Go to your seller panel to renew it, or to see the products concerned.',
    ])('may still be reworded: %s', (text) => {
      expect(said(mail, text)).toEqual([]);
    });
  });
});

it('names a badge in no mail', () => {
  const text = 'Your offers now show the badge.';
  const open = EDITABLE_MAIL_IDS.flatMap((mail) =>
    stateIdsOf(mail).flatMap((state) => {
      const texts = mailTextsOf(mail, state)!;
      return texts.parts
        .filter(({ lock }) => lock === null)
        .map(({ id }) => ({ mail, state, id, same: defaultEdit(texts) }));
    }),
  );
  expect(open.length).toBeGreaterThan(50);
  for (const { mail, state, id, same } of open) {
    const checked = checkEditedText(mail, state, { ...same, texts: { ...same.texts, [id]: text } });
    const problem = { code: 'content.badge', part: id };
    expect(checked.fits ? [] : checked.problems).toContainEqual(problem);
  }
});
