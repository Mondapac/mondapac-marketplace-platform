import { createHash } from 'node:crypto';
import type { MailTexts } from '../../../platform/mail/texts/mail-parts';
import {
  defaultEdit,
  parseEditedText,
  type EditedMailText,
} from '../../../platform/mail/texts/edited-text';
import type { MailTextRow, StoredMailText } from '../domain/mail-text';

// Comparing the words of two texts of a mail, and what an admin's two-step code is for (email texts plan PR
// 1.1). Pure. Whether a text fits its mail is `platform/mail/texts`.

const canonical = (text: EditedMailText): string =>
  JSON.stringify([
    Object.entries(text.texts).sort(([a], [b]) => (a < b ? -1 : 1)),
    [...text.removed].sort(),
    text.added.map(({ id, after, text: words }) => [id, after, words]),
  ]);

export const isSameText = (one: EditedMailText, other: EditedMailText): boolean =>
  canonical(one) === canonical(other);

/**
 * What the two-step code of a publish is for: this mail in this state, at this version, with these
 * words. A draft that changes needs another code.
 */
export function mailTextProofSubject(
  row: Pick<MailTextRow, 'mailId' | 'stateId' | 'version'>,
  draft: EditedMailText,
): string {
  const hash = createHash('sha256')
    .update(JSON.stringify([row.mailId, row.stateId, row.version, canonical(draft)]))
    .digest('hex');
  return `mail-text:${row.version}:${hash}`;
}

/** What is sent for a stored text: the default when there is none or it cannot be read. */
export const textOrDefault = (stored: StoredMailText | null, texts: MailTexts): EditedMailText =>
  (stored === null ? null : parseEditedText(stored.text)) ?? defaultEdit(texts);

/** What a small fix never changes: the slots, the numbers, and whether the text says "not". */
const factsOf = (text = ''): string => {
  const words = text.replace(/\{\w+\}/gu, ' ').replace(/[\u2018\u2019]/gu, "'");
  return [
    [...new Set(text.match(/\{\w+\}/gu) ?? [])].sort(),
    words.match(/\d+/gu) ?? [],
    words.match(/\b(?:not|no|never|none|nothing|without|cannot|\w+n't)\b/giu)?.length ?? 0,
  ].join('|');
};

/**
 * Whether the translations can still stand beside the new text: the same parts, with the same slots,
 * numbers and negations. A change that says no is never a small fix. The rest of the meaning is for the admin to
 * judge, and for the second one, who reads which choice was made.
 */
export function keepsTranslations(before: EditedMailText, after: EditedMailText): boolean {
  const paragraphs = (text: EditedMailText) =>
    text.added.map(({ id, after: place, text: words }) => `${id} ${place} ${factsOf(words)}`);
  const parts = new Set([...Object.keys(before.texts), ...Object.keys(after.texts)]);
  return (
    [...before.removed].sort().join() === [...after.removed].sort().join() &&
    paragraphs(before).join('|') === paragraphs(after).join('|') &&
    [...parts].every((id) => factsOf(before.texts[id]) === factsOf(after.texts[id]))
  );
}

/** Every word a text says, to search in. */
export const spokenWords = (text: EditedMailText): string => [...wordsOf(text).values()].join('\n');

/** One part whose words differ between two texts; null where the part is not in the mail. */
export interface ChangedPart {
  readonly part: string;
  readonly before: string | null;
  readonly after: string | null;
}

function wordsOf(text: EditedMailText): ReadonlyMap<string, string> {
  const words = new Map(Object.entries(text.texts));
  for (const id of text.removed) words.delete(id);
  for (const { id, text: added } of text.added) words.set(id, added);
  return words;
}

/** The parts that say something else, by the name of the part. */
export function changedParts(
  before: EditedMailText,
  after: EditedMailText,
): readonly ChangedPart[] {
  const [was, is] = [wordsOf(before), wordsOf(after)];
  return [...new Set([...was.keys(), ...is.keys()])]
    .sort()
    .filter((part) => was.get(part) !== is.get(part))
    .map((part) => ({ part, before: was.get(part) ?? null, after: is.get(part) ?? null }));
}

/** Where the added paragraphs stand, in their order, when that differs; the same words may only have moved. */
export function movedParagraphs(
  before: EditedMailText,
  after: EditedMailText,
): { readonly before: readonly string[]; readonly after: readonly string[] } | null {
  const places = (text: EditedMailText) =>
    text.added.map(({ id, after: place }) => `${id} after ${place}`);
  const [was, is] = [places(before), places(after)];
  return was.join('|') === is.join('|') ? null : { before: was, after: is };
}

/** The added paragraphs that are in both texts and stand after another part. */
export function movedPlaces(
  before: EditedMailText,
  after: EditedMailText,
): readonly { readonly part: string; readonly before: string; readonly after: string }[] {
  return after.added.flatMap(({ id, after: place }) => {
    const was = before.added.find((paragraph) => paragraph.id === id)?.after;
    return was === undefined || was === place ? [] : [{ part: id, before: was, after: place }];
  });
}
