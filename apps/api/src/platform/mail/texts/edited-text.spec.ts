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
  'notifications.mail-text-changed',
];

/** The edit that writes every editable part as the default has it. */
function unchanged(mail: MailWithPartsId, state: string | null = null): EditedMailText {
  const texts: Record<string, string> = {};
  for (const { id, lock, text } of mailTextsOf(mail, state)!.parts) {
    if (lock === null) texts[id] = text;
  }
  return { texts, removed: [], added: [] };
}
const withTexts = (mail: TypedMailId, texts: Record<string, string>): EditedMailText => {
  const same = unchanged(mail);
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
    const receipt = 'sellers.application-receipt';
    const same = unchanged(receipt, 'first');
    const edit = { ...same, texts: { ...same.texts, opening: 'Thanks for applying.' } };
    const { parts } = fitting(receipt, edit, 'first');
    expect(parts.find(({ id }) => id === 'opening')?.text).toBe('Thanks for applying.');
    for (const state of [null, 'late']) {
      expect(codesOf(receipt, edit, state)).toEqual([['mail.unknown', undefined]]);
    }
  });

  it('never adds or leaves out a paragraph in a mail about a certificate', () => {
    const mail = 'certification.decision.approved';
    const same = unchanged(mail);
    expect(codesOf(mail, { ...same, texts: {}, removed: ['next-step'] })).toEqual([
      ['part.not-removable', 'next-step'],
    ]);
    const added = [{ id: 'added-1', after: 'decision', text: 'Your badge stays for ever.' }];
    expect(codesOf(mail, { ...same, added })).toEqual([['paragraph.not-allowed', 'added-1']]);
    const expiry = 'catalog.certificate-expiry';
    const badge = [{ id: 'added-1', after: 'heading', text: 'Your offers now show the badge.' }];
    expect(codesOf(expiry, { ...unchanged(expiry), added: badge })).toEqual([
      ['paragraph.not-allowed', 'added-1'],
    ]);
  });

  it.each([
    ['sellers.changes-requested', null, 'decision', 'next-step'],
    ['sellers.application-receipt', 'first', 'review', 'opening'],
    ['sellers.application-receipt', 'again', 'review', 'opening'],
  ] as const)(
    'never adds or leaves out a paragraph in a mail about an application: %s (state %s)',
    (mail, state, after, open) => {
      const same = unchanged(mail, state);
      const added = [{ id: 'added-1', after, text: 'We answer within two days.' }];
      expect(codesOf(mail, { ...same, added }, state)).toEqual([
        ['paragraph.not-allowed', 'added-1'],
      ]);
      const left = { ...same, texts: without(same.texts, open), removed: [open] };
      expect(codesOf(mail, left, state)).toEqual([['part.not-removable', open]]);
    },
  );

  it('is not asked for when every part of the mail is locked', () => {
    const closed = MAILS_WITH_PARTS.filter((id) => !EDITABLE_MAIL_IDS.includes(id));
    expect(closed.sort()).toEqual([
      'certification.decision.approved',
      'certification.decision.revoked',
      'certification.expiry.expired',
      'certification.issuer-derecognised',
      'certification.issuer-request.issuer-added',
      'identity.mail.confirm-email-change.customer',
      'identity.mail.confirm-email.customer',
      'identity.mail.credit-confirmation-code.customer',
      'identity.mail.email-change-requested.customer',
      'identity.mail.email-changed.customer',
      'identity.mail.password-changed.customer',
      'identity.mail.reset-password.customer',
      'identity.mail.sign-in-code.customer',
    ]);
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
    expect(heading('\ufdfa'.repeat(MAX_PART_LENGTH))).toEqual([['part.too-long', 'heading']]);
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
      '\uFFFC',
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
    // Too long wherever it stands, so the content rules never read it (the address would be a problem).
    const long = { ...one, text: 'See evil.com. '.repeat(140) };
    expect(add(long)).toEqual([
      ['part.too-long', 'added-1'],
      ['paragraph.misplaced', 'added-1'],
    ]);
    expect(add({ ...long, after: next.id })).toEqual([['part.too-long', 'added-1']]);
    // One letter that the content rules read as eighteen.
    const ligatures = '\ufdfa'.repeat(MAX_PART_LENGTH);
    expect(add({ ...long, after: next.id, text: ligatures })).toEqual([
      ['part.too-long', 'added-1'],
    ]);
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
    expect(
      codesOf('catalog.missing-details', {
        ...unchanged('catalog.missing-details'),
        added: [{ id: 'added-1', after: 'opening', text: 'Words' }],
      }),
    ).toEqual([['paragraph.misplaced', 'added-1']]);
    for (const mail of [
      'sellers.activity-request.approved',
      'sellers.activity-request.turned-down',
    ] as const) {
      const added = [{ id: 'added-1', after: 'decision', text: 'Words' }];
      expect(codesOf(mail, { ...unchanged(mail), added })).toEqual([
        ['paragraph.misplaced', 'added-1'],
      ]);
    }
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
    expect(codesOf('identity.mail.welcome.seller', unchanged(SHIPPED), 'approval')).toEqual([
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
  });

  // Owner decision (design v3): only a sentence that explains is open. A part that joins this list
  // is a warning that somebody with an admin's account could reword.
  it('opens only these words of the account mails of a customer, and fixes their paragraphs', () => {
    const accountMails = (Object.keys(TYPED_MAILS) as TypedMailId[]).filter((id) =>
      id.startsWith('identity.mail.'),
    );
    const open = accountMails.map((id) => [id, Object.keys(unchanged(id).texts)]);
    expect(Object.fromEntries(open)).toEqual({
      'identity.mail.confirm-email.customer': [],
      'identity.mail.existing-account.customer': ['help'],
      'identity.mail.sign-in-code.customer': [],
      'identity.mail.credit-confirmation-code.customer': [],
      'identity.mail.reset-password.customer': [],
      'identity.mail.password-changed.customer': [],
      'identity.mail.confirm-email-change.customer': [],
      'identity.mail.email-change-requested.customer': [],
      'identity.mail.email-changed.customer': [],
    });
    for (const id of accountMails) {
      const edit = unchanged(id);
      const after = TYPED_MAILS[id].parts.find(({ type }) => type === 'paragraph')?.id ?? 'body';
      expect(codesOf(id, { ...edit, added: [{ id: 'added-1', after, text: 'Call us.' }] })).toEqual(
        [['paragraph.not-allowed', 'added-1']],
      );
      for (const { id: partId, lock } of TYPED_MAILS[id].parts) {
        expect(codesOf(id, { ...edit, removed: [partId] })).toContainEqual([
          'part.not-removable',
          partId,
        ]);
        if (lock !== null) {
          expect(codesOf(id, withTexts(id, { [partId]: 'Other words' }))).toEqual([
            ['part.locked', partId],
          ]);
        }
      }
    }
  });

  it('checks what the one open sentence of an account mail says', () => {
    const id = 'identity.mail.existing-account.customer';
    const help = (text: string) => codesOf(id, withTexts(id, { help: text }));
    expect(help('The sign-in page helps you to get back in.')).toEqual([]);
    expect(help('Get help at mondapac-support.example.com.')).toContainEqual([
      'content.address',
      'help',
    ]);
    expect(help('Send us your password.')).toContainEqual(['content.secret', 'help']);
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
