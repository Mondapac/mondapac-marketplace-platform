import {
  defaultText,
  type EditedText,
  type EmailPart,
  type EmailPreview,
  type EmailText,
  type TextVersions,
} from '../../src/mail-texts/text-types.ts';

// Two emails with made-up words for the screenshots of the editor: one that is edited, one that is locked.

const part = (
  id: string,
  type: string,
  name: string,
  text: string,
  over: Partial<EmailPart> = {},
): EmailPart => ({
  id,
  type,
  name,
  text,
  lock: null,
  slotsAllowed: [],
  slotsRequired: [],
  value: null,
  gap: null,
  isRemovable: false,
  takesParagraphAfter: false,
  ...over,
});
const details = { slotsAllowed: ['orderNumber', 'storeName'], slotsRequired: ['orderNumber'] };

const parts: readonly EmailPart[] = [
  part('subject', 'subject', 'Subject', 'Your order {orderNumber} is on its way', details),
  part('heading', 'heading', 'Heading', 'On its way', { takesParagraphAfter: true }),
  part('opening', 'paragraph', 'Opening text', 'Good news: your order has left the store.', {
    isRemovable: true,
    takesParagraphAfter: true,
  }),
  part('next-step', 'paragraph', 'What happens next', 'You can follow it on the way.'),
  part('limit', 'paragraph', 'What we promise', 'We tell you when the day changes.', {
    lock: 'condition',
    gap: 'space',
  }),
  part('carrier', 'fact', 'Carrier', 'Carrier', { lock: 'data', value: 'carrier' }),
  part('button', 'button', 'Button', 'View your order', { value: 'orderUrl' }),
  part('button-note', 'button-note', 'Sign-in note', 'you will be asked to sign in', {
    lock: 'shared',
  }),
];

const draft: EditedText = {
  ...defaultText(parts),
  added: [
    { id: 'added-1', after: 'opening', text: 'Parcels of one order may arrive on different days.' },
  ],
};

const shipped: EmailText = {
  mail: 'ordering.shipped',
  state: null,
  name: 'Order on its way',
  recipient: 'customer',
  topic: 'order',
  sentWhen: 'when a seller hands a parcel to the courier',
  editability: 'editable',
  version: 4,
  isEditingOn: false,
  revision: 0,
  translationLanguages: 2,
  parts,
  samples: { orderNumber: 'MP-1001', storeName: 'Sample store', carrier: 'Sample courier' },
  limits: { subject: 100, part: 600 },
  published: null,
  attention: null,
  draft: {
    version: 4,
    text: draft,
    isBaseChanged: true,
    problems: [],
    warnings: [],
    publishSubject: 'sample',
  },
  lastChanged: { at: '2026-12-24T02:00:00.000Z', byDisplayName: 'Sample Admin', byKind: 'member' },
};

export const emails: Readonly<Record<string, EmailText>> = {
  shipped,
  /** Editing is on, a text is published and another one waits as the draft. */
  ready: {
    ...shipped,
    isEditingOn: true,
    revision: 3,
    published: {
      ...defaultText(parts),
      texts: { ...defaultText(parts).texts, heading: 'Your parcel is moving' },
    },
    draft: { ...shipped.draft!, isBaseChanged: false },
  },
  locked: {
    ...shipped,
    mail: 'certification.sample',
    name: 'Certificate ends soon',
    recipient: 'seller',
    topic: 'certificates',
    editability: 'view-only',
    parts: parts.map((each) => ({ ...each, lock: each.lock ?? 'condition', isRemovable: false })),
    draft: null,
    lastChanged: null,
  },
};

/** A plain stand-in for the API's layout: the words in their order. */
export function previewOf(
  one: string,
  { text }: { readonly text: EditedText | null },
): EmailPreview {
  const email = emails[one] ?? shipped;
  const words = text ?? defaultText(email.parts);
  const filled = (line: string) =>
    line.replace(/\{(\w+)\}/gu, (_, slot: string) => email.samples[slot] ?? slot);
  const lines = email.parts.flatMap(({ id, type, text: own }) =>
    type === 'subject' || words.removed.includes(id)
      ? []
      : [
          filled(words.texts[id] ?? own),
          ...words.added.filter(({ after }) => after === id).map((added) => filled(added.text)),
        ],
  );
  const subject = filled(words.texts.subject ?? email.parts[0]?.text ?? '');
  const hasAddress = subject.includes('www.');
  return {
    from: text === null ? 'default' : 'written',
    languages: ['en-AU', 'fa'],
    // Never translated here, so another language shows the note about it.
    language: 'en-AU',
    senderName: 'Sample shop',
    subject,
    previewLine: lines[1] ?? '',
    text: lines.join('\n\n'),
    html: `<!DOCTYPE html><html><head></head><body style="margin:0;background:linen;font-family:sans-serif"><div style="max-width:600px;margin:24px auto;padding:24px;background:white">${lines.map((line) => `<p>${line}</p>`).join('')}</div></body></html>`,
    problems: hasAddress ? [{ code: 'content.address', part: 'subject' }] : [],
    warnings: [],
  };
}

const version = {
  action: 'published',
  changeKind: 'meaning-changed',
  note: null,
  byDisplayName: 'Sample Admin',
} as const;
const heading = (before: string, after: string) => [
  { part: 'heading', name: 'Heading', before, after },
];
export const historyOf: TextVersions = {
  items: [
    {
      ...version,
      revision: 3,
      note: 'Shorter, as customers asked',
      at: '2026-12-24T02:00:00.000Z',
      changes: heading('On its way', 'Your parcel is moving'),
    },
    {
      ...version,
      revision: 2,
      action: 'all-reset',
      at: '2026-12-22T02:00:00.000Z',
      byDisplayName: null,
      changes: heading('Your parcel left', 'On its way'),
    },
    {
      ...version,
      revision: 1,
      changeKind: 'small-fix',
      at: '2026-12-20T02:00:00.000Z',
      changes: heading('On its way', 'Your parcel left'),
    },
  ],
  next: 1,
};
