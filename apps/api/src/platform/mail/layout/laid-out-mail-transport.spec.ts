import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { MailSendError, type MailMessage, type OutgoingMail } from '../mail-transport';
import { LaidOutMailTransport } from './laid-out-mail-transport';
import { readMailText, type MailAction } from './mail-document';
import {
  DEFAULT_FOOTER_LINE,
  escapeHtml,
  PLAIN_TEXT_RULE,
  renderHtml,
  renderPlainText,
  REPLY_FOOTER_LINE,
  type MailLayoutSettings,
} from './render-mail';

const SETTINGS: MailLayoutSettings = {
  locale: 'en-AU',
  html: true,
  assetBaseUrl: 'https://www.mondapac.com.au/email/',
  supportEmail: 'support@mondapac.com.au',
  companyLine: 'Mondapac Pty Ltd · ABN 00 000 000 000 · Brisbane QLD',
  linkOrigins: ['https://www.mondapac.com.au', 'https://x.test'],
  trackingHosts: ['auspost.com.au', 'uber.com'],
};

const PART_REJECTED = [
  'A seller could not take part of your order',
  '',
  'Sorry: a seller could not fill part of your order, so that part was cancelled.',
  '',
  'Order reference: MP-24F7-K9Q2',
  'Refunded in full: A$24.00',
  '',
  'The refund goes back the way you paid: to your card, your store credit, or both. Your bank may take a few days. If your order has other sellers, their parts go on as before.',
  '',
  'View your order (you will be asked to sign in):',
  'https://www.mondapac.com.au/account/orders/o1',
  '',
].join('\n');

function message(text: string, extra: Partial<MailMessage> = {}): MailMessage {
  return {
    mail: 'notifications.part-rejected',
    to: 'someone@example.test',
    from: { address: 'no-reply@mondapac.com.au', name: 'Mondapac' },
    subject: 'A seller could not take part of your order',
    text,
    family: 'refund',
    marketId: testMarketContext('AU', 'default').marketId,
    ...extra,
  };
}

async function layOut(
  sent: MailMessage,
  settings: MailLayoutSettings = SETTINGS,
): Promise<OutgoingMail> {
  const out: OutgoingMail[] = [];
  await new LaidOutMailTransport(
    {
      send: (mail) => {
        out.push(mail);
        return Promise.resolve();
      },
    },
    () => Promise.resolve(settings),
  ).send(sent);
  return out[0]!;
}

describe('readMailText (email standard section 5)', () => {
  it('maps the part-rejected text to the parts of the standard sample 06', () => {
    const doc = readMailText(PART_REJECTED, 'refund');

    expect(doc.heading).toBe('A seller could not take part of your order');
    expect(doc.preheader).toBe(
      'A seller could not fill part of your order, so that part was cancelled.',
    );
    expect(doc.blocks).toEqual([
      {
        kind: 'paragraph',
        text: 'Sorry: a seller could not fill part of your order, so that part was cancelled.',
      },
      { kind: 'facts', rows: [{ label: 'Order reference', value: 'MP-24F7-K9Q2' }] },
      {
        kind: 'amount',
        label: 'Refunded in full',
        amount: 'A$24.00',
        notes: [
          'The refund goes back the way you paid: to your card, your store credit, or both.',
          'Your bank may take a few days.',
        ],
      },
      {
        kind: 'notice',
        tone: 'info',
        text: 'If your order has other sellers, their parts go on as before.',
      },
    ]);
    expect(doc.actions).toEqual([
      {
        label: 'View your order',
        url: 'https://www.mondapac.com.au/account/orders/o1',
        note: 'You will be asked to sign in.',
      },
    ]);
    expect(doc.footerLine).toBeNull();
  });

  it('reads the sign-in code, its details, the security notice and the small print', () => {
    const doc = readMailText(
      [
        'Your sign-in code',
        'Enter this code on the Mondapac page where you asked for it:',
        '482913',
        'The code works for 10 minutes and only in the browser that asked for it. It was requested on 5 December 2026 at 8:45:00 pm AEST. Never share it: Mondapac will never ask you for it.',
        'This email is about your customer account. A seller account with the same email is separate.',
        "If you didn't ask for this, you can ignore this email.",
        'This is an automatic message from Mondapac. Replies are not read.',
      ].join('\n\n'),
      'security',
    );

    expect(doc.blocks).toEqual([
      { kind: 'paragraph', text: 'Enter this code on the Mondapac page where you asked for it:' },
      { kind: 'code', code: '482913' },
      {
        kind: 'detail',
        text: 'The code works for 10 minutes and only in the browser that asked for it. It was requested on 5 December 2026 at 8:45:00 pm AEST.',
      },
      {
        kind: 'notice',
        tone: 'security',
        text: 'Never share it: Mondapac will never ask you for it.',
      },
    ]);
    expect(doc.smallPrint).toEqual([
      'This email is about your customer account. A seller account with the same email is separate.',
      "If you didn't ask for this, you can ignore this email.",
    ]);
    expect(doc.footerLine).toBe(
      'This is an automatic message from Mondapac. Replies are not read.',
    );
    // The preview line never holds the code.
    expect(doc.preheader).not.toContain('482913');
  });

  it('reads "Label: URL" as the button, the cart count, the items and the marketing footer', () => {
    const account = readMailText(
      'Confirm your email\n\nOpen the link below.\n\nConfirm email: https://x.test/c#t',
      'account',
    );
    expect(account.actions).toEqual([{ label: 'Confirm email', url: 'https://x.test/c#t' }]);

    const cart = readMailText(
      [
        'Your cart is waiting',
        '',
        'Items in your cart: 3',
        'They are not reserved, and prices and stock may change.',
        '',
        'View your cart (you will be asked to sign in):',
        'https://x.test/cart',
        '',
        '--',
        'You receive this email because you agreed to marketing email from Mondapac.',
        'Unsubscribe at any time: https://x.test/u?token=1',
        'Contact us: support@mondapac.com.au',
      ].join('\n'),
      'marketing',
    );
    expect(cart.blocks).toEqual([
      {
        kind: 'count',
        label: 'Items in your cart',
        count: '3',
        note: 'They are not reserved, and prices and stock may change.',
      },
    ]);
    expect(cart.marketingFooter).toEqual([
      'You receive this email because you agreed to marketing email from Mondapac.',
      'Unsubscribe at any time: https://x.test/u?token=1',
      'Contact us: support@mondapac.com.au',
    ]);
    expect(cart.body).not.toContain('Unsubscribe');

    const order = readMailText(
      'Order confirmation\n\nThank you.\n\nItems:\n- Tea, 500 g x 2\n- Saffron x 1',
      'order',
    );
    expect(order.blocks.at(-1)).toEqual({
      kind: 'items',
      items: [
        { name: 'Tea, 500 g', quantity: '2' },
        { name: 'Saffron', quantity: '1' },
      ],
    });
  });

  it('takes the subject as the heading of a text that opens with a sentence', () => {
    const doc = readMailText(
      'You asked for the tag "Ramadan".\n\nIt was added to the list.',
      'account',
      'Your suggested tag was added',
    );
    expect(doc.heading).toBe('Your suggested tag was added');
    expect(doc.blocks[0]).toEqual({ kind: 'paragraph', text: 'You asked for the tag "Ramadan".' });
  });

  it('keeps the facts as prose and puts only the security sentences in the notice', () => {
    const doc = readMailText(
      'Your two-step sign-in changed\n\nToo many wrong codes were entered for your seller account. On 5 Dec 2026, 9:00 am two-step sign-in was locked for a while; it unlocks by itself. If this was not you, change your password.',
      'security',
    );
    expect(doc.blocks).toEqual([
      {
        kind: 'paragraph',
        text: 'Too many wrong codes were entered for your seller account. On 5 Dec 2026, 9:00 am two-step sign-in was locked for a while; it unlocks by itself.',
      },
      { kind: 'notice', tone: 'security', text: 'If this was not you, change your password.' },
    ]);
  });

  it('never drops a word: every text line reaches a part of the mail', () => {
    const doc = readMailText(PART_REJECTED, 'refund');
    const html = renderHtml(doc, 'subject', SETTINGS)!;
    for (const word of PART_REJECTED.replace(/https?:\/\/\S+/gu, '').match(
      /[A-Za-z$0-9.]{4,}/gu,
    )!) {
      expect([word, html.includes(escapeHtml(word))]).toEqual([word, true]);
    }
  });
});

describe('renderPlainText (email standard section 7)', () => {
  it('wraps the text, unchanged, in the MONDAPAC frame with the footer', () => {
    const text = renderPlainText(readMailText(PART_REJECTED, 'refund'), SETTINGS);
    expect(text).toBe(
      [
        'MONDAPAC',
        PLAIN_TEXT_RULE,
        '',
        PART_REJECTED.trim(),
        '',
        PLAIN_TEXT_RULE,
        DEFAULT_FOOTER_LINE,
        'Need help? support@mondapac.com.au',
        'Mondapac Pty Ltd · ABN 00 000 000 000 · Brisbane QLD',
        '',
      ].join('\n'),
    );
  });

  it('keeps each part of the company line on one line in the HTML part', () => {
    const html = renderHtml(readMailText(PART_REJECTED, 'refund'), 'subject', SETTINGS)!;
    expect(html).toContain('<span style="white-space:nowrap;">Mondapac Pty Ltd</span> · ');
    expect(html).toContain('<span style="white-space:nowrap;">Brisbane QLD</span>');
  });

  it('leaves out the support and company lines a Market has not set', () => {
    const text = renderPlainText(readMailText(PART_REJECTED, 'refund'), {
      ...SETTINGS,
      supportEmail: null,
      companyLine: null,
    });
    expect(text.endsWith(`${PLAIN_TEXT_RULE}\n${DEFAULT_FOOTER_LINE}\n`)).toBe(true);
  });

  it('does not say "Replies are not read" under a text that asks for a reply', () => {
    const text = renderPlainText(
      readMailText('Hi,\n\nQuestions? Reply to this email.', 'account', 'Subject'),
      SETTINGS,
    );
    expect(text).toContain(REPLY_FOOTER_LINE);
    expect(text).not.toContain('Replies are not read');
  });
});

describe('LaidOutMailTransport (email standard sections 2, 4, 9)', () => {
  it('sends the framed plain text and the HTML part, and keeps the unsubscribe header', async () => {
    const mail = await layOut(message(PART_REJECTED, { listUnsubscribe: 'https://x.test/u?t=1' }));
    expect(mail.text.startsWith('MONDAPAC\n')).toBe(true);
    expect(mail.html).toContain('<html lang="en-AU" dir="ltr">');
    expect(mail.html).toContain('>Refund</span>');
    expect(mail.html).toContain(
      '<img src="https://www.mondapac.com.au/email/logo-horizontal-fullcolour@2x.png" width="160" height="28" alt="Mondapac"',
    );
    expect(mail.html).toContain('href="https://www.mondapac.com.au/account/orders/o1"');
    expect(mail.listUnsubscribe).toBe('https://x.test/u?t=1');
  });

  describe('the tracking button of the shipped mail', () => {
    const TEXT = 'Shipped\n\nIt is on its way.\n\nView your order: https://x.test/o1';
    const shipped = async (url: string, tracking: boolean) => {
      const read = readMailText(TEXT, 'order', 'Shipped');
      const button = { label: 'Track your delivery', url, ...(tracking ? { tracking } : {}) };
      const document = { ...read, actions: [button as MailAction, ...read.actions] };
      return (await layOut(message(TEXT, { family: 'order', document }))).html!;
    };

    it.each([
      'https://auspost.com.au/mypost/track/#/details/AP1',
      'https://track.uber.com/abc?x=1',
      'https://www.mondapac.com.au/track/1',
    ])('links to a listed delivery company, or to an own page: %s', async (url) => {
      expect(await shipped(url, true)).toContain(`<a href="${escapeHtml(url)}"`);
    });

    it.each([
      'https://evil.example/track',
      'https://auspost.com.au.evil.example/x',
      'https://evilauspost.com.au/x',
      'https://auspost.com.au@evil.example/x',
      'https://user:pass@auspost.com.au/x',
      'https://auspost.com.au:8443/x',
      'http://auspost.com.au/x',
      'javascript:alert(1)//auspost.com.au',
      'https://auspost.com.au\\@evil.example/x',
      'https://www.mondapac.com.au\\@evil.example/x',
      'https://auspost.\tcom.au/x',
      ' https://auspost.com.au/x',
      'not a url',
    ])('leaves the button out for any other link: %s', async (url) => {
      const html = await shipped(url, true);
      expect(html).not.toContain('Track your delivery');
      expect(html).not.toContain(escapeHtml(url));
      // The order button is then the first, so the orange one.
      expect(html).toMatch(/bgcolor="#FE7002"[^>]*>\s*<a href="https:\/\/x\.test\/o1"/u);
    });

    it('writes the address that was checked, not the string', async () => {
      const html = await shipped('https://aus%70ost.com.au/x', true);
      expect(html).toContain('<a href="https://auspost.com.au/x"');
    });

    it('gives no other button a link to a delivery company', async () => {
      expect(await shipped('https://auspost.com.au/x', false)).not.toContain('auspost.com.au');
    });
  });

  it('passes on that the sender wants to hear of a blocked address', async () => {
    expect((await layOut(message(PART_REJECTED, { whenBlocked: 'fail' }))).whenBlocked).toBe(
      'fail',
    );
    expect((await layOut(message(PART_REJECTED))).whenBlocked).toBeUndefined();
  });

  it('refuses a document of another family, which could hide a marketing mail', async () => {
    const document = readMailText(PART_REJECTED, 'marketing', 'Subject');
    await expect(layOut(message(PART_REJECTED, { document }))).rejects.toThrow(MailSendError);
  });

  it('sends no HTML part when the Market has it off or has no logo host', async () => {
    expect(
      (await layOut(message(PART_REJECTED), { ...SETTINGS, html: false })).html,
    ).toBeUndefined();
    expect(
      (await layOut(message(PART_REJECTED), { ...SETTINGS, assetBaseUrl: null })).html,
    ).toBeUndefined();
  });

  it('escapes every value: a seller-typed product name cannot become markup', async () => {
    const hostile = '<img src=x onerror=alert(1)> "Tea" & <b>co</b>';
    const mail = await layOut(
      message(`Order confirmation\n\nThank you.\n\nItems:\n- ${hostile} x 1`, { family: 'order' }),
    );
    expect(mail.html).not.toContain('<img src=x');
    expect(mail.html).not.toContain('<b>co</b>');
    expect(mail.html).toContain(escapeHtml(hostile));
    // The plain text keeps the platform's words as they are.
    expect(mail.text).toContain(hostile);
  });

  it('links only http(s) URLs and never shows a raw URL in the HTML', async () => {
    const mail = await layOut(
      message('Confirm your email\n\nOpen it.\n\nConfirm email: javascript:alert(1)', {
        family: 'account',
      }),
    );
    expect(mail.html).not.toContain('href="javascript:');
    const ok = await layOut(
      message('Confirm your email\n\nOpen it.\n\nConfirm email: https://x.test/c?a=1&b="2"', {
        family: 'account',
      }),
    );
    expect(ok.html).toContain('href="https://x.test/c?a=1&amp;b=&quot;2&quot;"');
  });

  it('makes the footer lines links also after a full-width colon', () => {
    const doc = readMailText('Hello\n\nText.', 'marketing');
    const marketingFooter = [
      '随时退订：点击：https://x.test/u?token=1',
      '联系我们：support@mondapac.com.au',
    ];
    const html = renderHtml({ ...doc, marketingFooter }, 'S', SETTINGS);
    expect(html).toMatch(/<a href="https:\/\/x\.test\/u\?token=1"[^>]*>随时退订：点击<\/a>/u);
    expect(html).toContain('<a href="mailto:support@mondapac.com.au"');
  });

  it("makes a button only of a URL on the Market's own origins (Hassan, PR 1685)", async () => {
    const mail = await layOut(
      message('Confirm your email\n\nOpen it.\n\nConfirm email: https://evil.example/login', {
        family: 'account',
      }),
    );
    expect(mail.html).not.toContain('href="https://evil.example');
    expect(mail.html).toContain('>Confirm email</span>');
    // The plain text still carries the platform's words.
    expect(mail.text).toContain('https://evil.example/login');
    // A look-alike host is not the Market's origin either.
    const lookAlike = await layOut(
      message('Hi\n\nOpen.\n\nOpen: https://www.mondapac.com.au.evil.example/x', {
        family: 'account',
      }),
    );
    expect(lookAlike.html).not.toMatch(/<a href="https?:/u);
  });

  it('mirrors the layout for a right-to-left Market language', async () => {
    const mail = await layOut(message(PART_REJECTED), { ...SETTINGS, locale: 'fa-IR' });
    expect(mail.html).toContain('<html lang="fa-IR" dir="rtl">');
    expect(mail.html).toContain('text-align:right;');
  });
});
