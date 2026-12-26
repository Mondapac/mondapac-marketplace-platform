import { EMAILS_PATH, type EmailRow } from './types.ts';

// One email with its text (email texts plan PR 1.7): what the API answers, and the rules of the form that
// need no request. What the words may say is checked by the API alone, through the preview.

export interface EmailPart {
  readonly id: string;
  readonly type: string;
  readonly name: string;
  /** The default words; of a value (a button, an amount) the label beside it. */
  readonly text: string;
  /** Why nobody edits it; null: the words are open. */
  readonly lock: 'data' | 'safety' | 'shared' | 'condition' | null;
  readonly slotsAllowed: readonly string[];
  readonly slotsRequired: readonly string[];
  /** The detail the platform puts beside the words. */
  readonly value: string | null;
  /** `space`: it goes on in the paragraph before it. `line`: it stands on the line after it. */
  readonly gap: 'line' | 'space' | null;
  readonly isRemovable: boolean;
  readonly takesParagraphAfter: boolean;
}

export interface AddedParagraph {
  readonly id: string;
  readonly after: string;
  readonly text: string;
}

/** A text as it is stored: the words of every open part, the paragraphs left out and the added ones. */
export interface EditedText {
  readonly texts: Readonly<Record<string, string>>;
  readonly removed: readonly string[];
  readonly added: readonly AddedParagraph[];
}

export interface TextProblem {
  readonly code: string;
  readonly part: string | null;
}

export interface EmailDraft {
  readonly version: number;
  readonly text: EditedText;
  readonly isBaseChanged: boolean;
  readonly problems: readonly TextProblem[];
  readonly warnings: readonly TextProblem[];
}

export interface EmailText extends Pick<
  EmailRow,
  'mail' | 'state' | 'name' | 'recipient' | 'topic' | 'sentWhen' | 'editability' | 'version'
> {
  readonly isEditingOn: boolean;
  readonly parts: readonly EmailPart[];
  readonly samples: Readonly<Record<string, string>>;
  readonly limits: { readonly subject: number; readonly part: number };
  readonly published: EditedText | null;
  readonly attention: {
    readonly reason: 'misfit' | 'default-changed';
    readonly problems: readonly TextProblem[];
  } | null;
  readonly draft: EmailDraft | null;
  readonly lastChanged: {
    readonly at: string;
    readonly byDisplayName: string | null;
    readonly byKind: 'member' | 'platform' | 'system';
  } | null;
}

export interface EmailPreview {
  readonly from: 'written' | 'draft' | 'published' | 'default';
  readonly languages: readonly string[];
  readonly language: string;
  readonly senderName: string;
  readonly subject: string;
  readonly previewLine: string;
  readonly text: string;
  readonly html: string | null;
  readonly problems: readonly TextProblem[];
  readonly warnings: readonly TextProblem[];
}

const ADDED_IDS = ['added-1', 'added-2', 'added-3'] as const;
export const MAX_ADDED = ADDED_IDS.length;

export const emailTextPath = (mail: string, state: string | null): string =>
  `${EMAILS_PATH}/${mail}${state === null ? '' : `?state=${encodeURIComponent(state)}`}`;

/** The words as they are stored, so that a space at the end or a line break is no change. */
export const tidy = (text: string): string => text.replace(/\s+/gu, ' ').trim();

/**
 * A stored text as the form shows it, against the parts the email has today: an open part that the text does
 * not know has its default words, and what is not there any more goes.
 */
function fitted(text: EditedText | null, parts: readonly EmailPart[]): EditedText {
  const removed = parts
    .filter(({ id, isRemovable }) => isRemovable && text?.removed.includes(id) === true)
    .map(({ id }) => id);
  return {
    texts: Object.fromEntries(
      parts.flatMap(({ id, lock, text: words }) =>
        lock !== null || removed.includes(id) ? [] : [[id, text?.texts[id] ?? words] as const],
      ),
    ),
    removed,
    added: text?.added ?? [],
  };
}

/** What the form opens with: the draft, else the text that is in force, else the default. */
export const startingText = ({ draft, published, parts }: EmailText): EditedText =>
  fitted(draft?.text ?? published, parts);

export const defaultText = (parts: readonly EmailPart[]): EditedText => fitted(null, parts);

/** The text as it is sent to the API, and as two texts are compared. */
export const tidyText = ({ texts, removed, added }: EditedText): EditedText => ({
  texts: Object.fromEntries(
    Object.keys(texts)
      .sort()
      .map((id) => [id, tidy(texts[id] ?? '')]),
  ),
  removed: [...removed].sort(),
  added: added.map((paragraph) => ({ ...paragraph, text: tidy(paragraph.text) })),
});

export const isSameText = (a: EditedText, b: EditedText): boolean =>
  JSON.stringify(tidyText(a)) === JSON.stringify(tidyText(b));

/** The id of the next added paragraph; null when there are three. */
export const nextAddedId = ({ added }: EditedText): string | null =>
  ADDED_IDS.find((id) => added.every((paragraph) => paragraph.id !== id)) ?? null;

/** The parts of one paragraph of the email together: a part after a space goes on in the one before it. */
export function paragraphsOf(parts: readonly EmailPart[]): readonly (readonly EmailPart[])[] {
  const groups: EmailPart[][] = [];
  for (const part of parts) {
    const last = groups.at(-1);
    if (part.gap === 'space' && last !== undefined) last.push(part);
    else groups.push([part]);
  }
  return groups;
}

/** `{orderNumber}` in words: "order number". */
export const slotWords = (slot: string): string =>
  slot.replace(/[A-Z]/gu, (letter) => ` ${letter.toLowerCase()}`);

/** What is wrong with the details in the words: required ones that are gone, and ones this part does not know. */
export function slotFaults(
  { slotsAllowed, slotsRequired }: Pick<EmailPart, 'slotsAllowed' | 'slotsRequired'>,
  text: string,
): { readonly missing: readonly string[]; readonly unknown: readonly string[] } {
  const used = [...text.matchAll(/\{(\w+)\}/gu)].map(([, slot]) => slot ?? '');
  return {
    missing: slotsRequired.filter((slot) => !used.includes(slot)),
    unknown: [...new Set(used)].filter((slot) => !slotsAllowed.includes(slot)),
  };
}

/** One line of a comparison; null: the text does not have the paragraph. */
export interface TextDifference {
  readonly id: string;
  /** Null: an added paragraph. */
  readonly name: string | null;
  readonly first: string | null;
  readonly second: string | null;
}

/** The parts whose words differ between two texts, in the order of the email. */
export function differences(
  parts: readonly EmailPart[],
  first: EditedText,
  second: EditedText,
): readonly TextDifference[] {
  const wordsOf = (text: EditedText, id: string) => {
    const words = text.texts[id] ?? text.added.find((paragraph) => paragraph.id === id)?.text;
    return words === undefined ? null : tidy(words);
  };
  const lines = parts.flatMap(({ id, name, lock }) => (lock === null ? [{ id, name }] : []));
  const added = ADDED_IDS.map((id) => ({ id: id, name: null }));
  const placeOf = (text: EditedText, id: string) =>
    text.added.find((paragraph) => paragraph.id === id)?.after;
  return [...lines, ...added]
    .map(({ id, name }) => ({
      id,
      name,
      first: wordsOf(first, id),
      second: wordsOf(second, id),
    }))
    .filter(
      (line) => line.first !== line.second || placeOf(first, line.id) !== placeOf(second, line.id),
    );
}

/**
 * The page the preview's frame shows. The empty sandbox of the frame stops every script, form and window; the
 * target makes a click on a link ask for a window, so it does nothing instead of leaving the email.
 */
export const frameDocument = (html: string): string =>
  html.replace(/<head>/iu, '<head><base target="_blank">');

/** The mails whose open parts have a rule that no check can hold (ADR-0071): said above the fields. */
export const NOTED_MAILS = ['sellers.changes-requested', 'sellers.application-receipt'] as const;
