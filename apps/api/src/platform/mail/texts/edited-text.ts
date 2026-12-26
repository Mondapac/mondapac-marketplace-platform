import { createHash } from 'node:crypto';
import { z } from 'zod';
import { keepsSlots } from './compose-mail';
import type { MailPart, MailTexts, TextPart } from './mail-parts';
import {
  mailDefinition,
  MAILS_WITH_PARTS,
  mailTextsOf,
  registeredMailId,
  stateIdsOf,
  type MailDefinition,
  type MailWithPartsId,
} from './mail-registry';

// The text an admin wrote for a mail (email texts plan PR 0.2, ADR-0075): its shape, the checks it must
// pass, and the parts of the mail it makes. Pure. The same checks run when a text is saved, when it is
// published and again when a mail is sent, so a text that a new release no longer fits is never used.

/** A paragraph that the default does not have. Its id is stable: translations are kept under it. */
const addedParagraph = z.strictObject({
  id: z.enum(['added-1', 'added-2', 'added-3']),
  /** The part of the default it stands after. */
  after: z.string(),
  text: z.string(),
});

const editedText = z.strictObject({
  /** The words of every part that may be edited, by part id, also of those that did not change. */
  texts: z.record(z.string(), z.string()),
  /** Paragraphs of the default that are left out. */
  removed: z.array(z.string()).max(50),
  added: z.array(addedParagraph).max(3),
});

export type EditedMailText = z.infer<typeof editedText>;

export const MAX_SUBJECT_LENGTH = 100;
export const MAX_PART_LENGTH = 600;

export type MailTextProblemCode =
  /** No mail or state of the registry has this name, or the mail has no typed parts. */
  | 'mail.unknown'
  | 'mail.view-only'
  | 'text.unreadable'
  | 'part.unknown'
  | 'part.locked'
  /** A part that may be edited is neither written nor left out: the default gained one. */
  | 'part.missing'
  | 'part.not-removable'
  | 'part.blank'
  | 'part.too-long'
  /** A line break, or a character nobody sees. */
  | 'part.hidden-characters'
  | 'part.slots'
  | 'paragraph.not-allowed'
  | 'paragraph.misplaced';

export interface MailTextProblem {
  readonly code: MailTextProblemCode;
  /** The part or added paragraph it is about. */
  readonly part?: string;
}

/** The default texts of a mail in one of its states; null when there is no such mail or state, or no parts. */
export function defaultMailTexts(mailId: string, stateId: string | null): MailTexts | null {
  const id = registeredMailId(mailId);
  return id === null ? null : mailTextsOf(id, stateId);
}

/** The mails a text can be in force for: nobody may only view them, and a part of them is not locked. */
export const EDITABLE_MAIL_IDS: readonly MailWithPartsId[] = MAILS_WITH_PARTS.filter(
  (id) =>
    mailDefinition(id).access === 'editable' &&
    stateIdsOf(id).some((stateId) =>
      mailTextsOf(id, stateId)!.parts.some(({ lock }) => lock === null),
    ),
);

/** SHA-256 (hex) of the words of a default: another value means that the code's text changed. */
export const defaultFingerprint = (texts: MailTexts): string =>
  createHash('sha256')
    .update(JSON.stringify(texts.parts.map(({ id, type, text }) => [id, type, text])))
    .digest('hex');

/** Control, format and private characters, and what is drawn as nothing (Hangul fillers, blank Braille). */
const HIDDEN =
  /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800\uFFFC\u{1D159}]/u;

function wordsProblem(part: MailPart, text: string): MailTextProblemCode | null {
  if (text.trim() === '') return 'part.blank';
  if (text.length > (part.type === 'subject' ? MAX_SUBJECT_LENGTH : MAX_PART_LENGTH)) {
    return 'part.too-long';
  }
  if (HIDDEN.test(text)) return 'part.hidden-characters';
  const outsideSlots = text.replace(/\{\w+\}/gu, '');
  return /[{}]/u.test(outsideSlots) || !keepsSlots(part, text) ? 'part.slots' : null;
}

/**
 * No paragraph comes or goes in the mails about sign-in and account safety (owner decision, design v3),
 * nor in those the registry marks as `fixed`: about a certificate or an application.
 */
const fixedParagraphs = (mail: MailDefinition): boolean =>
  mail.topic === 'security' || mail.paragraphs === 'fixed';

const isRemovable = (part: MailPart): boolean =>
  part.lock === null &&
  part.type === 'paragraph' &&
  !('keep' in part) &&
  (part.slots?.required.length ?? 0) === 0;

/** The parts nothing may stand after: they are outside the content, or at its end. */
const NOTHING_AFTER: readonly MailPart['type'][] = [
  'subject',
  'button',
  'button-note',
  'small-print',
  'footer-line',
];

/** Whether a paragraph may stand after the part: never between two parts that belong together. */
function takesParagraphAfter(parts: readonly MailPart[], id: string): boolean {
  const index = parts.findIndex((part) => part.id === id);
  const part = parts[index];
  if (part === undefined || NOTHING_AFTER.includes(part.type)) return false;
  const next = parts[index + 1];
  return next === undefined || (next.gap === undefined && !next.type.endsWith('-note'));
}

const paragraphOf = ({ id, text }: { id: string; text: string }): TextPart => ({
  id,
  type: 'paragraph',
  name: 'Added paragraph',
  text,
  lock: null,
});

function problemsOf(
  mail: MailDefinition,
  { parts }: MailTexts,
  edit: EditedMailText,
): readonly MailTextProblem[] {
  const problems: MailTextProblem[] = [];
  const report = (code: MailTextProblemCode | null, part: string) => {
    if (code !== null) problems.push({ code, part });
  };
  const byId = new Map(parts.map((part) => [part.id, part]));
  const removed = new Set(edit.removed);
  for (const [id, text] of Object.entries(edit.texts)) {
    const part = byId.get(id);
    if (part === undefined) report('part.unknown', id);
    else if (part.lock !== null) report('part.locked', id);
    else report(wordsProblem(part, text), id);
  }
  for (const id of removed) {
    const part = byId.get(id);
    if (part === undefined) report('part.unknown', id);
    else if (fixedParagraphs(mail) || !isRemovable(part)) report('part.not-removable', id);
  }
  for (const { id, lock } of parts) {
    if (lock === null && !removed.has(id) && !Object.hasOwn(edit.texts, id)) {
      report('part.missing', id);
    }
  }
  const seen = new Set(byId.keys());
  for (const paragraph of edit.added) {
    if (fixedParagraphs(mail) || seen.has(paragraph.id)) {
      report('paragraph.not-allowed', paragraph.id);
    } else if (!takesParagraphAfter(parts, paragraph.after)) {
      report('paragraph.misplaced', paragraph.id);
    } else {
      report(wordsProblem(paragraphOf(paragraph), paragraph.text), paragraph.id);
    }
    seen.add(paragraph.id);
  }
  return problems;
}

/** The parts of the default with the words of the edit. What is locked always comes from the default. */
function withEdit(texts: MailTexts, edit: EditedMailText): MailTexts {
  const removed = new Set(edit.removed);
  const parts: MailPart[] = [];
  // A part that stood beside a removed one takes its place, so it does not join the part before.
  let place: { readonly gap: MailPart['gap'] } | null = null;
  for (const part of texts.parts) {
    const { gap: ownGap, ...rest } = part;
    const gap: MailPart['gap'] = ownGap !== undefined && place !== null ? place.gap : ownGap;
    if (removed.has(part.id)) {
      place = { gap };
    } else {
      place = null;
      const text = part.lock === null ? edit.texts[part.id]!.trim() : part.text;
      parts.push({ ...rest, text, ...(gap === undefined ? {} : { gap }) });
    }
    for (const paragraph of edit.added) {
      if (paragraph.after === part.id) {
        parts.push(paragraphOf({ id: paragraph.id, text: paragraph.text.trim() }));
      }
    }
  }
  return { ...texts, parts };
}

export type CheckedMailText =
  | { readonly fits: true; readonly texts: MailTexts; readonly edit: EditedMailText }
  | { readonly fits: false; readonly problems: readonly MailTextProblem[] };

/**
 * Checks an edited text, whatever the store holds, against the mail as the code has it today. When it
 * fits, `texts` is the whole mail to compose; when anything does not, the default is sent instead.
 */
export function checkEditedText(
  mailId: string,
  stateId: string | null,
  stored: unknown,
): CheckedMailText {
  const refuse = (code: MailTextProblemCode): CheckedMailText => ({
    fits: false,
    problems: [{ code }],
  });
  const id = registeredMailId(mailId);
  if (id === null) return refuse('mail.unknown');
  const mail = mailDefinition(id);
  if (mail.access === 'view-only') return refuse('mail.view-only');
  const texts = defaultMailTexts(id, stateId);
  if (texts === null) return refuse('mail.unknown');
  const parsed = editedText.safeParse(stored);
  if (!parsed.success) return refuse('text.unreadable');
  const problems = problemsOf(mail, texts, parsed.data);
  return problems.length > 0
    ? { fits: false, problems }
    : { fits: true, texts: withEdit(texts, parsed.data), edit: parsed.data };
}
