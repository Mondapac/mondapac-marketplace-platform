import { fingerprintOf } from '@mondapac/translation-kit';
import type { MailPart, MailTexts } from './mail-parts';
import { isValuePart, partKey } from './compose-mail';
import { TRANSLATED_MAILS } from './mail-registry';

// The one move of the translations of a mail from its old key to the keys of its parts (email texts
// plan PR 0.1). Until then a mail had one text, `<mail id>.body`; now it has one per part. The old
// English is put together again from the parts, so a translation is only ever cut along the lines
// that the English had, and only when it was written for exactly that English.

/** The move of one old key to the keys that replace it. */
export interface KeyMove {
  /** The key that left the code. */
  readonly from: string;
  /** The fingerprint its English must have in the catalogue: any other English is not this one. */
  readonly fingerprint: string;
  /** Every key that takes its place, also those no translation can be cut for. */
  readonly into: readonly string[];
  /**
   * The texts of the new keys in a translation of the old one; null when its paragraphs or lines
   * are not one to one with the English. A key left out stays without a translation.
   */
  readonly split: (text: string) => ReadonlyMap<string, string> | null;
}

/** What stood after the value of a fact in the old text and is no part's label. */
const OLD_VALUES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  // The tracking lines were English words of the code, filled in after the carrier.
  'notifications.order-shipped': { carrier: '{carrier}{tracking}' },
};

/** The parts that the old English did not have, or not as lines of their own. */
const NOT_IN_OLD_TEXT: Readonly<Record<string, readonly string[]>> = {
  'notifications.order-shipped': ['tracking-number', 'tracking-link'],
  'notifications.order-ready-pickup': ['collect-by'],
  'notifications.order-confirmation': ['not-a-tax-invoice'],
  'notifications.order-confirmation-accepted': ['not-a-tax-invoice'],
  'notifications.order-confirmation-awaiting': ['not-a-tax-invoice'],
};

/** One line of the old text: the parts that stood in it, and how its text is cut. */
interface OldLine {
  readonly english: string;
  readonly cut: (line: string) => readonly (readonly [part: MailPart, text: string])[];
}

const nothing: OldLine['cut'] = () => [];
const whole =
  (part: MailPart): OldLine['cut'] =>
  (line) => [[part, line]];

/** `<label>: <value>`; no label is cut from a line that does not end with exactly that value. */
const beforeValue =
  (part: MailPart, value: string): OldLine['cut'] =>
  (line) => {
    if (!line.endsWith(value)) return [];
    const label = /^(.+?)\s*[:：]\s*$/u.exec(line.slice(0, line.length - value.length));
    return label === null ? [] : [[part, label[1]!]];
  };

/** `<label> (<note>):`, or `<label>:` for a button without a note. */
const buttonLine =
  (button: MailPart, note: MailPart | null): OldLine['cut'] =>
  (line) => {
    const match =
      note === null
        ? /^(.+?)\s*[:：]$/u.exec(line)
        : /^(.+?)\s*[(（]([^()（）]+)[)）]\s*[:：]$/u.exec(line);
    if (match === null) return [];
    return note === null
      ? [[button, match[1]!]]
      : [
          [button, match[1]!],
          [note, match[2]!.trim()],
        ];
  };

/** The old text's paragraphs, each a list of lines. */
function oldLayout(mailId: string, texts: MailTexts): readonly (readonly OldLine[])[] {
  const paragraphs: OldLine[][] = [];
  const parts = texts.parts;
  parts.forEach((part, index) => {
    if (part.type === 'subject' || part.type === 'button-note') return;
    if (NOT_IN_OLD_TEXT[mailId]?.includes(part.id) === true) return;
    const lines: OldLine[] = [];
    if (!isValuePart(part)) {
      lines.push({ english: part.text, cut: whole(part) });
    } else if (part.type === 'items' || part.type === 'code') {
      lines.push(
        { english: `${part.text}:`, cut: beforeValue(part, '') },
        { english: `{${part.value}}`, cut: nothing },
      );
    } else if (part.type === 'button') {
      const next = parts[index + 1];
      const note = next?.type === 'button-note' ? next : null;
      lines.push(
        {
          english: `${part.text}${note === null ? '' : ` (${note.text})`}:`,
          cut: buttonLine(part, note),
        },
        { english: `{${part.value}}`, cut: nothing },
      );
    } else {
      const value = OLD_VALUES[mailId]?.[part.id] ?? `{${part.value}}`;
      lines.push({ english: `${part.text}: ${value}`, cut: beforeValue(part, value) });
    }
    if (part.gap === undefined || paragraphs.length === 0) {
      paragraphs.push(lines);
      if (!isValuePart(part) && part.rows !== undefined) {
        paragraphs.push([{ english: `{${part.rows}}`, cut: nothing }]);
      }
      return;
    }
    const last = paragraphs.at(-1)!;
    if (part.gap === 'line') last.push(...lines);
    // Two parts in one line: nobody can tell where a translation passes from one to the other.
    else last.push({ english: `${last.pop()!.english} ${lines[0]!.english}`, cut: nothing });
  });
  return paragraphs;
}

const linesOf = (text: string): readonly (readonly string[])[] =>
  text
    .replace(/\r\n?/gu, '\n')
    .trim()
    .split(/\n\s*\n/u)
    .map((paragraph) =>
      paragraph
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== ''),
    );

function moveOf(mailId: string, texts: MailTexts): KeyMove {
  const layout = oldLayout(mailId, texts);
  const english = layout.map((lines) => lines.map((line) => line.english).join('\n')).join('\n\n');
  return {
    from: `${mailId}.body`,
    fingerprint: fingerprintOf(`${english}\n`),
    into: texts.parts
      .filter((part) => part.type !== 'subject')
      .map((part) => partKey(mailId, part)),
    split: (text) => {
      const own = linesOf(text);
      const same =
        own.length === layout.length &&
        layout.every((lines, index) => lines.length === own[index]!.length);
      if (!same) return null;
      return new Map(
        layout
          .flatMap((lines, p) => lines.flatMap((line, l) => line.cut(own[p]![l]!)))
          .map(([part, cut]) => [partKey(mailId, part), cut]),
      );
    },
  };
}

/** Mails made after the parts: no translation of them was ever one text. */
const NEVER_ONE_TEXT: readonly string[] = [
  'notifications.points-ending',
  'notifications.terms-change',
  'notifications.credit-settled',
  'notifications.credit-taken-back',
];

/**
 * The moves of the translated mails that were one text. The account mails of `identity` were not: a text of
 * theirs that is still whole kept its key, and one that was cut was cut inside a line, where nobody can tell
 * which words of a translation belong to which part.
 */
export const MAIL_KEY_MOVES: readonly KeyMove[] = Object.entries(TRANSLATED_MAILS)
  .filter(([id]) => id.startsWith('notifications.') && !NEVER_ONE_TEXT.includes(id))
  .map(([id, texts]) => moveOf(id, texts));
