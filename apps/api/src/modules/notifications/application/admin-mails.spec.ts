import { editedMail } from '../../../../test/support/edited-mail-texts';
import { checkEditedText, defaultEdit } from '../../../platform/mail/texts/edited-text';
import { mailTextsOf } from '../../../platform/mail/texts/mail-registry';
import { NO_EDITED_TEXTS as NONE } from '../../../platform/mail/texts/mail-texts-in-force';
import { offerQueueBacklogMail, supportMessageMail } from './admin-mails';

// What the values of each mail are. That the words and the layout did not change is pinned in
// test/notification-mail-parts.spec.ts. The backlog mail (slice 8b, Reza's review): a subject with the numbers
// per reason, the limits in the summary, and a wait line that stays true next to "more than the limit".

const limits = { count: 50, hours: 24 };
const mail = (reason: 'age' | 'size' | 'both', count: number, hours: number) =>
  offerQueueBacklogMail({ reason, limits, count, hours, marketId: 'AU' }, NONE);

describe('the Offer queue backlog mail', () => {
  it('names the numbers in the subject, per reason', () => {
    expect(mail('age', 3, 25).subject).toBe(
      'Offer review queue is behind (AU): oldest waited 25 business hours',
    );
    expect(mail('size', 51, 2).subject).toBe(
      'Offer review queue is behind (AU): 51 Offers waiting',
    );
    expect(mail('both', 51, 1).subject).toBe(
      'Offer review queue is behind (AU): 51 Offers waiting, oldest 1 business hour',
    );
  });

  it('states the limits in the summary', () => {
    expect(mail('age', 3, 25).text).toContain(
      'The oldest Offer has waited more than 24 business hours, the limit in Settings.',
    );
    expect(mail('size', 51, 2).text).toContain(
      'More than 50 Offers are waiting, the limit in Settings.',
    );
    expect(
      offerQueueBacklogMail(
        {
          reason: 'size',
          limits: { count: 1, hours: 1 },
          count: 2,
          hours: 0,
          marketId: 'ZZ',
        },
        NONE,
      ).text,
    ).toContain('More than 1 Offer is waiting, the limit in Settings.');
  });

  it('never shows a wait that contradicts the limit: at least, or less than 1 hour', () => {
    // A 24.4-hour wait floors to 24 against a 24-hour limit.
    expect(mail('age', 3, 24).text).toContain(
      'Oldest Offer has waited: at least 24 business hours',
    );
    expect(mail('size', 51, 0).text).toContain(
      'Oldest Offer has waited: less than 1 business hour',
    );
    expect(mail('size', 51, 0).subject).toBe(
      'Offer review queue is behind (AU): 51 Offers waiting',
    );
    expect(mail('age', 3, 1).text).toContain('at least 1 business hour\n');
  });

  it('is plain text with every slot filled and no link', () => {
    for (const m of [mail('age', 3, 25), mail('size', 51, 0), mail('both', 90, 40)]) {
      expect(`${m.subject}\n${m.text}`).not.toMatch(/\{\w+\}|https?:|<|@/);
    }
  });
});

describe('supportMessageMail', () => {
  const facts = {
    name: 'Sara Ahmadi',
    email: 'sara@example.com',
    orderReference: 'MP-10482',
    topic: 'order-problem',
    message: 'One jar arrived broken.\nPhoto to follow.',
  } as const;

  it('names the topic and order in the subject and lists the fields as Label: value lines', () => {
    const mail = supportMessageMail(facts, NONE);
    expect(mail.subject).toBe('Contact form: Order problem, order MP-10482');
    expect(mail.text).toContain('Email: sara@example.com');
    expect(mail.text).toContain('Order number: MP-10482');
    expect(mail.text).toContain('One jar arrived broken.\nPhoto to follow.');
    const none = supportMessageMail({ ...facts, orderReference: null, topic: 'other' }, NONE);
    expect(none.subject).toBe('Contact form: Something else');
    expect(none.text).toContain('Order number: Not given');
  });

  // The layout read these words before: a link became our button, and what follows "--" was cut off.
  it('shows what the shopper wrote as plain paragraphs, whatever it is', () => {
    const lines = [
      'Pay here: https://seller.au.mondapac.test/x',
      'Do not share: my code is {name}',
      '--',
      'Sara',
    ];
    const name = 'Click: https://seller.au.mondapac.test/y';
    const mail = supportMessageMail({ ...facts, name, message: lines.join('\n') }, NONE);
    const { actions, blocks, body, footerLine } = mail.document!;
    expect(footerLine).toBe('This is an automatic message from Mondapac. Replies are not read.');
    expect(actions).toEqual([]);
    expect(blocks[1]).toMatchObject({
      kind: 'facts',
      rows: [{ label: 'Name', value: name }, {}, {}, {}],
    });
    expect(blocks.slice(2)).toEqual(
      ['Message:', ...lines].map((text) => ({ kind: 'paragraph', text })),
    );
    expect(body).toContain(lines.join('\n'));
  });

  it('lets no added paragraph look like the words of the shopper', () => {
    const mail = 'notifications.support-message';
    const same = defaultEdit(mailTextsOf(mail, null)!);
    for (const after of ['message-label', 'message']) {
      const added = [{ id: 'added-1', after, text: 'Please answer soon.' }];
      expect(checkEditedText(mail, null, { ...same, added })).toEqual({
        fits: false,
        problems: [{ code: 'paragraph.misplaced', part: 'added-1' }],
      });
    }
  });
});

it('keeps the facts of an alert when its words are edited', () => {
  const edited = editedMail('notifications.offer-queue-backlog-alert', {
    subject: '{headline} in {marketId}',
  });
  const facts = { reason: 'size', limits, count: 51, hours: 2, marketId: 'AU' } as const;
  const { subject, text } = offerQueueBacklogMail(facts, edited);
  expect(subject).toBe('51 Offers waiting in AU');
  expect(text).toContain('Oldest Offer has waited: at least 2 business hours');
});
