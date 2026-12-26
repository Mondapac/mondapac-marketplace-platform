import { composeMail } from './compose-mail';
import {
  checkEditedText,
  defaultFingerprint,
  defaultMailTexts,
  EDITABLE_MAIL_IDS,
  MAX_PART_LENGTH,
  MAX_SUBJECT_LENGTH,
  type EditedMailText,
} from './edited-text';
import type { MailTexts } from './mail-parts';
import {
  mailDefinition,
  MAILS,
  MAILS_WITH_PARTS,
  mailTextsOf,
  stateIdsOf,
  TYPED_MAILS,
  type MailWithPartsId,
  type TypedMailId,
} from './mail-registry';

const READY_PICKUP = 'notifications.order-ready-pickup';
const SHIPPED = 'notifications.order-shipped';
const REVIEW = 'notifications.review-request-first';

const VIEW_ONLY = [
  'identity.mail.reset-password.admin',
  'identity.mail.password-changed.admin',
  'identity.mail.other-sessions-signed-out.admin',
  'identity.mail.enrol-second-factor.admin',
  'identity.mail.invitation.admin',
  'identity.mail.second-factor-changed.admin',
];

/** The edit that writes every editable part as the default has it. */
function unchanged(mail: MailWithPartsId, state: string | null = null): EditedMailText {
  const texts: Record<string, string> = {};
  for (const { id, lock, text } of mailTextsOf(mail, state)!.parts) {
    if (lock === null) texts[id] = text;
  }
  return { texts, removed: [], added: [] };
}
const withTexts = (
  mail: MailWithPartsId,
  texts: Record<string, string>,
  state: string | null = null,
): EditedMailText => {
  const same = unchanged(mail, state);
  return { ...same, texts: { ...same.texts, ...texts } };
};
const without = (texts: Record<string, string>, id: string) =>
  Object.fromEntries(Object.entries(texts).filter(([key]) => key !== id));
const codesOf = (mail: string, stored: unknown, state: string | null = null) => {
  const checked = checkEditedText(mail, state, stored);
  return checked.fits ? [] : checked.problems.map(({ code, part }) => [code, part]);
};
function fitting(mail: MailWithPartsId, edit: unknown, state: string | null = null): MailTexts {
  const checked = checkEditedText(mail, state, edit);
  if (!checked.fits) throw new Error(JSON.stringify(checked.problems));
  return checked.texts;
}
const textOf = (mail: TypedMailId, edit: unknown) =>
  composeMail(mail, fitting(mail, edit), TYPED_MAILS[mail].samples).text;

/** Every mail with parts that is not view only, in each of its states. */
const EDITABLE = MAILS_WITH_PARTS.filter((id) => mailDefinition(id).access === 'editable').flatMap(
  (id) => stateIdsOf(id).map((state) => [id, state] as const),
);

describe('an edited mail text', () => {
  it.each(EDITABLE)(
    'fits %s (state %s) with the words of the default, and changes nothing',
    (mail, state) => {
      const { parts } = mailTextsOf(mail, state)!;
      expect(fitting(mail, unchanged(mail, state), state).parts).toEqual(parts);
    },
  );

  it('belongs to one state of a mail, and says nothing in another', () => {
    const welcome = 'identity.mail.welcome.seller';
    const edit = withTexts(welcome, { help: 'Tell us about your shop.' }, 'approval');
    const { parts } = fitting(welcome, edit, 'approval');
    expect(parts.find(({ id }) => id === 'help')?.text).toBe('Tell us about your shop.');
    expect(parts.filter(({ id }) => id !== 'help')).toEqual(
      mailTextsOf(welcome, 'approval')!.parts.filter(({ id }) => id !== 'help'),
    );
    for (const state of [null, 'late']) {
      expect(codesOf(welcome, edit, state)).toEqual([['mail.unknown', undefined]]);
    }
  });

  it('puts the new words in the editable parts only', () => {
    const texts = fitting(SHIPPED, withTexts(SHIPPED, { subject: ' On its way to you ' }));
    expect(texts.parts[0]).toMatchObject({ id: 'subject', text: 'On its way to you' });
    expect(texts.parts.slice(1)).toEqual(TYPED_MAILS[SHIPPED].parts.slice(1));
    expect(texts.family).toBe(TYPED_MAILS[SHIPPED].family);
  });

  it('refuses a locked part, a part nobody knows and a part it does not mention', () => {
    expect(codesOf(SHIPPED, withTexts(SHIPPED, { reference: 'Your number' }))).toEqual([
      ['part.locked', 'reference'],
    ]);
    expect(codesOf(SHIPPED, withTexts(SHIPPED, { gone: 'Words' }))).toEqual([
      ['part.unknown', 'gone'],
    ]);
    const rest = without(unchanged(SHIPPED).texts, 'heading');
    expect(codesOf(SHIPPED, { ...unchanged(SHIPPED), texts: rest })).toEqual([
      ['part.missing', 'heading'],
    ]);
  });

  it('refuses words no mail may carry', () => {
    const heading = (text: string) => codesOf(SHIPPED, withTexts(SHIPPED, { heading: text }));
    expect(heading('  ')).toEqual([['part.blank', 'heading']]);
    expect(heading('x'.repeat(MAX_PART_LENGTH))).toEqual([]);
    expect(heading('x'.repeat(MAX_PART_LENGTH + 1))).toEqual([['part.too-long', 'heading']]);
    // A line break could start a header or a new part; a direction override or zero-width sign hides.
    for (const hidden of [
      '\r\n',
      '\n',
      '\u202E',
      '\u200B',
      '\u2028',
      '\uD800',
      '\u034F',
      '\u3164',
      '\u2800',
      '\uFE0F',
      '\uE000',
    ]) {
      expect(heading(`One${hidden}two`)).toEqual([['part.hidden-characters', 'heading']]);
    }
    expect(heading('Dear {name}')).toEqual([['part.slots', 'heading']]);
    expect(heading('A { brace')).toEqual([['part.slots', 'heading']]);
    expect(
      codesOf(SHIPPED, withTexts(SHIPPED, { subject: 'x'.repeat(MAX_SUBJECT_LENGTH + 1) })),
    ).toEqual([['part.too-long', 'subject']]);
  });

  it('leaves out a paragraph and adds up to three, where they may stand', () => {
    const before = TYPED_MAILS[REVIEW].parts;
    const removable = before.find((part) => part.type === 'paragraph' && part.lock === null)!;
    // The part after it stood on the next line; it now takes its place.
    const next = before[before.indexOf(removable) + 1]!;
    expect(next.gap).toBe('line');
    const rest = without(unchanged(REVIEW).texts, removable.id);
    const edit = {
      texts: rest,
      removed: [removable.id],
      added: [{ id: 'added-1', after: next.id, text: 'A word of ours.' }],
    };
    const texts = fitting(REVIEW, edit);
    expect(texts.parts.map(({ id }) => id)).toEqual(
      before
        .filter((part) => part !== removable)
        .flatMap(({ id }) => (id === next.id ? [id, 'added-1'] : [id])),
    );
    expect(texts.parts.find(({ id }) => id === next.id)).not.toHaveProperty('gap');
    expect(textOf(REVIEW, edit)).toContain(`\n\n${next.text}\n\nA word of ours.\n\n`);

    const add = (...added: object[]) => codesOf(REVIEW, { ...unchanged(REVIEW), added });
    const one = { id: 'added-1', after: 'subject', text: 'Words' };
    expect(add(one)).toEqual([['paragraph.misplaced', 'added-1']]);
    expect(add({ ...one, after: 'button' })).toEqual([['paragraph.misplaced', 'added-1']]);
    expect(add({ ...one, after: 'gone' })).toEqual([['paragraph.misplaced', 'added-1']]);
    expect(add({ ...one, after: removable.id })).toEqual([['paragraph.misplaced', 'added-1']]);
    const twice = { ...one, after: next.id };
    expect(add(twice)).toEqual([]);
    expect(add(twice, twice)).toContainEqual(['paragraph.not-allowed', 'added-1']);
    expect(add({ ...one, id: 'mine' })).toEqual([['text.unreadable', undefined]]);
  });

  it('keeps a safety line and what it speaks of, and a shared note', () => {
    for (const id of [
      'safety',
      'button-note',
      'reference',
      'subject',
      'button',
      'how-to-collect',
    ]) {
      expect(codesOf(READY_PICKUP, { ...unchanged(READY_PICKUP), removed: [id] })).toContainEqual([
        'part.not-removable',
        id,
      ]);
    }
  });

  it('never puts a paragraph between two parts that belong together', () => {
    // The amount and its note, and the opening of a reminder and the sentence under it.
    expect(
      codesOf('notifications.order-refunded', {
        ...unchanged('notifications.order-refunded'),
        added: [{ id: 'added-1', after: 'refunded', text: 'Words' }],
      }),
    ).toEqual([['paragraph.misplaced', 'added-1']]);
  });

  it('answers what the store may hold but nobody can read', () => {
    for (const stored of [null, 'text', [], {}, { ...unchanged(SHIPPED), lock: null }]) {
      expect(codesOf(SHIPPED, stored)).toEqual([['text.unreadable', undefined]]);
    }
    expect(codesOf('notifications.gone', unchanged(SHIPPED))).toEqual([
      ['mail.unknown', undefined],
    ]);
    // A mail without states has none, and one with states needs one.
    expect(codesOf(SHIPPED, unchanged(SHIPPED), 'late')).toEqual([['mail.unknown', undefined]]);
    // A mail without typed parts cannot be edited yet.
    expect(codesOf('sellers.application-receipt', unchanged(SHIPPED), 'first')).toEqual([
      ['mail.unknown', undefined],
    ]);
  });

  it('refuses every security mail of admins, whatever is stored for it', () => {
    const viewOnly = Object.entries(MAILS).filter(
      ([, mail]) => 'access' in mail && mail.access === 'view-only',
    );
    expect(viewOnly.map(([mail]) => mail)).toEqual(VIEW_ONLY);
    for (const [mail] of viewOnly) {
      expect(codesOf(mail, unchanged(SHIPPED))).toEqual([['mail.view-only', undefined]]);
    }
    for (const state of ['replaced', 'reset', 'locked']) {
      expect(
        codesOf('identity.mail.second-factor-changed.admin', unchanged(SHIPPED), state),
      ).toEqual([['mail.view-only', undefined]]);
    }
    // Nothing in them is shown as open either.
    for (const mail of MAILS_WITH_PARTS.filter((id) => VIEW_ONLY.includes(id))) {
      for (const state of stateIdsOf(mail)) expect(unchanged(mail, state).texts).toEqual({});
    }
  });

  // Owner decision (design v3): only a sentence that explains is open. A part that joins this list
  // is a warning that somebody with an admin's account could reword.
  it('opens only these words of the account mails, and fixes their paragraphs', () => {
    const accountMails = EDITABLE.filter(([id]) => id.startsWith('identity.mail.'));
    const open = accountMails.map(([id, state]) => [
      `${id}${state === null ? '' : ` ${state}`}`.replace('identity.mail.', ''),
      unchanged(id, state).texts,
    ]);
    const withWords = open.filter(([, texts]) => Object.keys(texts!).length > 0);
    expect(accountMails).toHaveLength(28);
    expect(Object.fromEntries(withWords)).toEqual({
      'existing-account.customer': {
        help: 'If you forgot your password, you can reset it on the sign-in page.',
      },
      'existing-account.seller': {
        help: 'If you forgot your password, you can reset it on the sign-in page.',
      },
      'welcome.seller approval': {
        help: 'Sign in to tell us about your business and your shop, then submit your application for review.',
      },
      'welcome.seller no-approval': { help: 'Sign in to go to your seller panel.' },
      'seller-approved.seller': {
        help: 'Begin with these three steps. Your seller panel shows the full list.',
      },
      'seller-rejected.seller': {
        help: 'Sign in to see the status of your application, or contact Mondapac support if you have questions.',
      },
      'seller-suspended.seller': { help: 'If you have questions, contact Mondapac support.' },
      'reviewer-notice.admin': {
        help: 'Open the review queue to see the applications waiting for a decision.',
      },
    });
    for (const [id, state] of accountMails) {
      const edit = unchanged(id, state);
      const { parts } = mailTextsOf(id, state)!;
      const after = parts.find(({ type }) => type === 'paragraph')?.id ?? 'body';
      const added = [{ id: 'added-1', after, text: 'Call us.' }];
      expect(codesOf(id, { ...edit, added }, state)).toEqual([
        ['paragraph.not-allowed', 'added-1'],
      ]);
      for (const { id: partId, lock } of parts) {
        expect(codesOf(id, { ...edit, removed: [partId] }, state)).toContainEqual([
          'part.not-removable',
          partId,
        ]);
        if (lock !== null) {
          expect(codesOf(id, withTexts(id, { [partId]: 'Other words' }, state), state)).toEqual([
            ['part.locked', partId],
          ]);
        }
      }
    }
  });

  it('offers no mail without an open part for editing', () => {
    const closed = MAILS_WITH_PARTS.filter((id) => !EDITABLE_MAIL_IDS.includes(id));
    // Eight of customers, six of admins, and the ten of sellers and agents that hold a link or tell of
    // a change of the sign-in, or have nothing to explain.
    expect(closed.filter((id) => id.endsWith('.customer'))).toHaveLength(8);
    expect(closed.filter((id) => id.endsWith('.admin')).sort()).toEqual([...VIEW_ONLY].sort());
    expect(closed.filter((id) => /\.(seller|agent)$/u.test(id)).sort()).toEqual([
      'identity.mail.confirm-email.seller',
      'identity.mail.confirm-second-factor-reset.seller',
      'identity.mail.invitation.agent',
      'identity.mail.invitation.seller',
      'identity.mail.other-sessions-signed-out.seller',
      'identity.mail.password-changed.seller',
      'identity.mail.reset-password.seller',
      'identity.mail.second-factor-changed.seller',
      'identity.mail.seller-reinstated.seller',
      'identity.mail.staff-invitation.seller',
    ]);
    expect(EDITABLE_MAIL_IDS).toContain('identity.mail.welcome.seller');
  });

  it('has a fingerprint that follows the words of the default', () => {
    const texts = defaultMailTexts(SHIPPED, null)!;
    const [first, ...rest] = texts.parts;
    expect(defaultFingerprint(texts)).toMatch(/^[0-9a-f]{64}$/);
    expect(defaultFingerprint({ ...texts, samples: {} })).toBe(defaultFingerprint(texts));
    expect(defaultFingerprint({ ...texts, parts: [{ ...first!, text: 'New' }, ...rest] })).not.toBe(
      defaultFingerprint(texts),
    );
  });
});
