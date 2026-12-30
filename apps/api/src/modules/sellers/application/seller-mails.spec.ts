import { STATE_PARTS } from '../../../platform/mail/texts/english-parts/store-mails';
import { composeInForce } from '../../../platform/mail/texts/compose-in-force';
import { checkEditedText } from '../../../platform/mail/texts/edited-text';
import {
  mailDefinition,
  MAILS_WITH_PARTS,
  mailTextsOf,
  stateIdsOf,
  type MailWithPartsId,
} from '../../../platform/mail/texts/mail-registry';
import {
  NO_EDITED_TEXTS,
  type EditedMailTexts,
} from '../../../platform/mail/texts/mail-texts-in-force';
import { activityRequestMail, applicationReceiptMail, changesRequestedMail } from './seller-mails';

// What the values of each mail are, and what nobody may reword. That the words and the layout did not
// change is pinned in test/seller-mail-parts.spec.ts.

const NONE = NO_EDITED_TEXTS;
const RECEIPT = 'sellers.application-receipt';
const receipt = {
  resubmission: false,
  submittedAt: '25 December 2026 at 11:00 am AEST',
  answerBy: 'Wednesday 30 December (AEST)',
  signInPage: 'https://seller.au.mondapac.test/sign-in',
};

/** The mail with other words for some of its parts, checked as the store does. */
function editedWith(
  mail: MailWithPartsId,
  state: string | null,
  words: Record<string, string>,
): EditedMailTexts {
  const texts: Record<string, string> = {};
  for (const { id, lock, text } of mailTextsOf(mail, state)!.parts) {
    if (lock === null) texts[id] = words[id] ?? text;
  }
  const checked = checkEditedText(mail, state, { texts, removed: [], added: [] });
  if (!checked.fits) throw new Error(JSON.stringify(checked.problems));
  return { of: (id, asked) => (id === mail && asked === state ? checked.texts : null) };
}

it('locks decisions, promises, what happens to an application and what AI is given', () => {
  const mails = MAILS_WITH_PARTS.filter((id) => id.startsWith('sellers.'));
  const locked = mails.flatMap((id) =>
    stateIdsOf(id).map((state) => {
      expect(mailDefinition(id).recipient).toBe('seller');
      const parts = mailTextsOf(id, state)!.parts.filter(({ lock }) => lock !== null);
      return [state === null ? id : `${id} ${state}`, parts.map((part) => part.id)];
    }),
  );
  const end = ['button-note', 'account-line', 'footer'];
  const difference = ['subject', 'heading', 'difference', 'settle-by', 'meanwhile', 'next-step'];
  expect(Object.fromEntries(locked)).toEqual({
    'sellers.application-receipt first': ['review', 'answer-by', 'while-waiting', ...end],
    'sellers.application-receipt again': ['review', 'answer-by', 'while-waiting', ...end],
    'sellers.changes-requested': ['subject', 'heading', 'decision', 'saved', ...end],
    ...Object.fromEntries(
      Object.keys(STATE_PARTS['sellers.seller-terms']).map((state) => [
        `sellers.seller-terms ${state}`,
        ['subject', 'heading', 'decision', 'effect', 'button-note', 'account-line', 'footer'],
      ]),
    ),
    ...Object.fromEntries(
      Object.keys(STATE_PARTS['sellers.payout-account']).map((state) => [
        `sellers.payout-account ${state}`,
        ['subject', 'heading', 'decision', 'effect', 'money', 'bank-details', ...end],
      ]),
    ),
    'sellers.tax-difference warns': [...difference, ...end],
    'sellers.tax-difference may-close': [...difference, ...end],
    'sellers.tax-difference closed': [...difference, ...end],
    'sellers.activity-request.approved': [
      'subject',
      'heading',
      'decision',
      'main-activity',
      'other-activities',
      'allowed',
    ],
    'sellers.activity-request.turned-down': [
      'subject',
      'heading',
      'decision',
      'main-activity',
      'other-activities',
      'reason',
    ],
    'sellers.application-reminder unfinished': ['stop', 'limit', 'account-line', 'footer'],
    'sellers.application-reminder ready': ['stop', 'limit', 'account-line', 'footer'],
    'sellers.area-waiting-confirm': ['request', 'promise', 'not-confirmed', 'leave', 'footer'],
    'sellers.area-open': ['open', 'one-email', 'footer'],
    'sellers.ai-access-enabled': ['decision', 'check-text', 'data-used', 'optional'],
  });
});

describe('applicationReceiptMail', () => {
  it('has a button only with a page to open', () => {
    expect(applicationReceiptMail(receipt, NONE).document!.actions).toEqual([
      {
        label: 'View your application',
        url: receipt.signInPage,
        note: 'You will be asked to sign in.',
      },
    ]);
    const without = applicationReceiptMail({ ...receipt, signInPage: null }, NONE);
    expect(without.document!.actions).toEqual([]);
    expect(without.text).not.toContain('sign in');
  });

  it('names the day of the answer only when one is promised', () => {
    expect(applicationReceiptMail(receipt, NONE).text).toContain(
      "email you when there's a decision. We'll answer by Wednesday 30 December (AEST).",
    );
    const without = applicationReceiptMail({ ...receipt, answerBy: null }, NONE);
    expect(without.text).not.toContain('answer by');
    expect(without.text).toContain("email you when there's a decision.\n");
  });

  it('takes the words in force of its own state only', () => {
    const edited = editedWith(RECEIPT, 'first', { opening: 'Thanks for applying.' });
    expect(applicationReceiptMail(receipt, edited).text).toContain(
      'Thanks for applying. We got your business and shop details on 25 December 2026',
    );
    const again = { ...receipt, resubmission: true };
    expect(applicationReceiptMail(again, edited)).toEqual(applicationReceiptMail(again, NONE));
  });

  it('is never composed without a state it has', () => {
    for (const state of [null, 'late']) {
      expect(() => composeInForce(RECEIPT, state, {}, undefined, NONE)).toThrow(/no texts/u);
    }
  });
});

it('says that changes are needed, and never which or why', () => {
  const { parts } = mailTextsOf('sellers.changes-requested', null)!;
  expect(parts.flatMap(({ slots }) => slots?.allowed ?? [])).toEqual([]);
  const { text } = changesRequestedMail({ signInPage: null }, NONE);
  expect(text).toContain('submit your application again. The details you gave us are saved');
});

describe('activityRequestMail', () => {
  const facts = { outcome: 'turned-down', main: null, others: [], reason: null } as const;

  it('says "none" for a store without activities', () => {
    expect(activityRequestMail(facts, NONE).document!.blocks[1]).toEqual({
      kind: 'facts',
      rows: [
        { label: 'Main activity', value: 'none' },
        { label: 'Other activities', value: 'none' },
      ],
    });
  });

  it('shows a reason of several lines as paragraphs, whatever its words are', () => {
    const reason = 'Send the licence.\n\nDo not share: the old one';
    const { document } = activityRequestMail({ ...facts, reason }, NONE);
    expect(document!.blocks.slice(2, 4)).toEqual([
      { kind: 'paragraph', text: 'Reason: Send the licence.' },
      { kind: 'paragraph', text: 'Do not share: the old one' },
    ]);
  });

  // A name that ends in a full stop was shown as a sentence when the layout read the words.
  it('shows an activity as a fact, whatever its name ends with', () => {
    const { document } = activityRequestMail({ ...facts, main: 'Fruit etc.' }, NONE);
    expect(document!.blocks[1]).toMatchObject({
      kind: 'facts',
      rows: [{ label: 'Main activity', value: 'Fruit etc.' }, { value: 'none' }],
    });
  });
});
