// What a mail is made of (email texts plan PR 0.1). Types only, so that every reader can load the
// data beside it: `identity` and `notifications` compose from it, `languages` moves translations with
// it, and the manifest generator (packages/translation-kit) reads the files of `parts/` through Node's
// type stripping. Those files therefore import types only.
import type { MailFamily } from '../layout/email-tokens';

/**
 * What a part is, and so how the layout shows it (email standard section 4). Nothing about the look
 * is worked out from the words. The first group is a text; the second is a label beside a value that
 * the platform fills in; the third belongs to the part before it. A `row` is a text with its own
 * label, "Label: words", shown like a fact.
 */
export const TEXT_PART_TYPES = [
  'subject',
  'heading',
  'paragraph',
  'info',
  'security',
  'detail',
  'row',
  'small-print',
  'footer-line',
] as const;
export const VALUE_PART_TYPES = ['fact', 'items', 'amount', 'count', 'code', 'button'] as const;
export const NOTE_PART_TYPES = ['amount-note', 'count-note', 'button-note'] as const;

export type TextPartType = (typeof TEXT_PART_TYPES)[number];
export type ValuePartType = (typeof VALUE_PART_TYPES)[number];
export type NotePartType = (typeof NOTE_PART_TYPES)[number];
export type MailPartType = TextPartType | ValuePartType | NotePartType;

/**
 * Why nobody may edit a part: `data` is the label of a value of the platform, `safety` a sentence
 * that protects the reader, `shared` a sentence that several mails say in the same words, or one
 * the layout goes by, `condition` a promise or a limit that the buyer may hold us to, or, to a seller, what a certificate
 * counts for, what happens to a product and what we check.
 */
export type MailPartLock = 'data' | 'safety' | 'shared' | 'condition';

interface PartBase {
  /** Unique in the mail; the last piece of its translation key. */
  readonly id: string;
  /** The whole translation key of a text that several mails share; absent: `<mail id>.<part id>`. */
  readonly key?: string;
  /** What the panel calls the part. */
  readonly name: string;
  /** The English text. In a value part it is the label; the value never stands in it. */
  readonly text: string;
  /** Null: the text may be edited. */
  readonly lock: MailPartLock | null;
  /**
   * Where the part starts in the plain text: a new paragraph (the default), a new line of the same
   * paragraph, or the same line after a space. A button's note always stands beside its label. A
   * `paragraph` after a space also goes on in the paragraph before it in the layout, so one of
   * the two can be locked.
   */
  readonly gap?: 'line' | 'space';
  /** The slots the text may hold, and those it must hold. Absent: none. */
  readonly slots?: { readonly allowed: readonly string[]; readonly required: readonly string[] };
}

export interface TextPart extends PartBase {
  readonly type: TextPartType | NotePartType;
  /** The text opens with a greeting before a colon ("Good news: …"), which the preview line leaves out. */
  readonly greeting?: true;
  /** May be reworded but not left out: a locked part speaks of it, or the mail makes no sense without it. */
  readonly keep?: true;
  /** An admin's paragraph may not stand after it: what follows belongs to it. */
  readonly holdsNext?: true;
  /** Left out of the mail when a slot it must hold has no value. */
  readonly optional?: true;
  /**
   * The slot with rows that the platform writes under the text, one a line: always locked, like the
   * value of a value part. A row "Label: value" is shown as a fact, any other as a paragraph.
   */
  readonly rows?: string;
}

export interface ValuePart extends PartBase {
  readonly type: ValuePartType;
  /** The slot that holds the value: always locked. */
  readonly value: string;
  /** Left out of the mail when the slot has no value. */
  readonly optional?: true;
  /** A button on one line of the plain text ("Label: link") instead of the link on its own line. */
  readonly inline?: true;
  /** A code whose text is a sentence with its own colon: the code is a paragraph under it. */
  readonly apart?: true;
  /** A button to a delivery company's own tracking page. */
  readonly tracking?: true;
}

export type MailPart = TextPart | ValuePart;

/**
 * A wording that the platform builds a value from, such as one row of a list. It is no part of the
 * mail and never edited, but it is translated under `<mail id>.<phrase id>` like one.
 */
export type MailPhrase = Pick<PartBase, 'id' | 'text' | 'slots'>;

/** The texts of one mail: what the composer needs. */
export interface MailTexts {
  readonly family: MailFamily;
  readonly parts: readonly MailPart[];
  /** Their ids differ from those of the parts. */
  readonly phrases?: readonly MailPhrase[];
  /** An example of every slot, for a preview. Never a real person's data. */
  readonly samples: Readonly<Record<string, string>>;
}
