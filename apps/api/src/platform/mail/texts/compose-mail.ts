import type { MailAction, MailBlock, MailDocument } from '../layout/mail-document';
import type { MailPart, MailTexts, TextPart, ValuePart } from './mail-parts';

// Composes a mail from its typed parts (email texts plan PR 0.1): the subject, the plain text and
// the document the layout shows. Pure. What a part looks like comes from its type; no word of a text
// is ever read for it, so a translated mail is laid out like the English one.

/** Texts of a language by translation key ({@link partKey}). */
export type PartTexts = Readonly<Record<string, string>>;

export interface ComposedParts {
  readonly subject: string;
  /** The plain text without a frame, as `MailMessage.text` carries it. */
  readonly text: string;
  readonly document: MailDocument;
  /** Whether the translated texts were used: all of them, or none. */
  readonly translated: boolean;
}

/** What the translation keys of a mail start with: two states of a mail never share a text. */
export const mailKey = (mailId: string, stateId: string | null): string =>
  stateId === null ? mailId : `${mailId}.${stateId}`;

/** The translation key of a part; `mail` is the mail's {@link mailKey}. */
export const partKey = (mail: string, part: MailPart): string => part.key ?? `${mail}.${part.id}`;

export const isValuePart = (part: MailPart): part is ValuePart => 'value' in part;

/** A text on one line, whatever a translator typed: no line break reaches a header or splits a part. */
const oneLine = (text: string): string => text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim();

const SLOT = /\{(\w+)\}/gu;

/** Fills the slots a part may use, in one pass; any other `{name}` stays visible so a test catches it. */
const fillSlots = (part: MailPart, text: string, values: Readonly<Record<string, string>>) =>
  text.replace(SLOT, (slot, name: string) =>
    part.slots?.allowed.includes(name) === true && Object.hasOwn(values, name)
      ? values[name]!
      : slot,
  );

/** An optional text without the value it is about; a value that was forgotten in any other stays visible. */
const isLeftOut = (part: TextPart, values: Readonly<Record<string, string>>): boolean =>
  part.optional === true &&
  (part.slots?.required ?? []).some((name) => !Object.hasOwn(values, name) || values[name] === '');

/** Whether an edited or translated text has only slots its part may use, and each one it must have. */
export function keepsSlots({ slots }: MailPart, text: string): boolean {
  const used = [...text.matchAll(SLOT)].map(([, name]) => name!);
  return (
    used.every((name) => slots?.allowed.includes(name)) &&
    (slots?.required ?? []).every((name) => used.includes(name))
  );
}

/**
 * The translated text of every part, or null when one of them is missing, blank or has other slots than
 * its part allows: the whole mail is then the default one, so a mail never mixes two languages.
 */
function translatedTexts(
  mailId: string,
  parts: readonly MailPart[],
  translated: PartTexts | undefined,
): readonly string[] | null {
  if (translated === undefined) return null;
  const texts: string[] = [];
  for (const part of parts) {
    const key = partKey(mailId, part);
    const text = Object.hasOwn(translated, key) ? oneLine(translated[key]!) : '';
    if (text === '' || !keepsSlots(part, text)) return null;
    texts.push(text);
  }
  return texts;
}

/** A part with the words and the value it has in this mail. */
type Filled =
  | { readonly part: TextPart; readonly text: string }
  | { readonly part: ValuePart; readonly text: string; readonly value: string };

/** The next part when it is the note of this one. */
const noteOf = (next: Filled | undefined, type: TextPart['type']): Filled | null =>
  next?.part.type === type ? next : null;

/** The lines a part takes in the plain text. A button's note stands in its label's line. */
function plainOf(entry: Filled, next: Filled | undefined): string {
  if (!('value' in entry)) return entry.text;
  const { part, text, value } = entry;
  if (part.type === 'items') return `${text}:\n${value}`;
  if (part.type === 'code') return part.apart ? `${text}\n\n${value}` : `${text}:\n${value}`;
  if (part.type !== 'button' || part.inline === true) return `${text}: ${value}`;
  const note = noteOf(next, 'button-note');
  return `${text}${note === null ? '' : ` (${note.text})`}:\n${value}`;
}

/** Between two texts of one line: a full stop of a script without spaces takes none after it. */
const spaceAfter = (text: string): string => (/[。！？]$/u.test(text) ? '' : ' ');

function plainTextOf(entries: readonly Filled[]): string {
  let text = '';
  entries.forEach((entry, index) => {
    if (entry.part.type === 'subject' || entry.part.type === 'button-note') return;
    const { gap } = entry.part;
    if (text !== '') text += gap === undefined ? '\n\n' : gap === 'line' ? '\n' : spaceAfter(text);
    text += plainOf(entry, entries[index + 1]);
  });
  return `${text}\n`;
}

/** One line of the items list as the order mails write it: `- <name> x <quantity>`. */
const ITEM_LINE = /^-?\s*(.+?)\s+[x×]\s+(\d+)$/u;

const itemOf = (line: string): { readonly name: string; readonly quantity?: string } => {
  const match = ITEM_LINE.exec(line);
  return match === null
    ? { name: line.replace(/^-\s*/u, '') }
    : { name: match[1]!, quantity: match[2]! };
};

/** Adds a paragraph, or goes on with the one before it when the part stands in the same line. */
function pushParagraph(blocks: MailBlock[], text: string, gap: MailPart['gap']): void {
  const last = blocks.at(-1);
  if (gap === 'space' && last?.kind === 'paragraph') {
    blocks[blocks.length - 1] = {
      kind: 'paragraph',
      text: `${last.text}${spaceAfter(last.text)}${text}`,
    };
  } else {
    blocks.push({ kind: 'paragraph', text });
  }
}

const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** The full stop of a script, for a note that stands in brackets in the plain text. */
function asSentence(text: string): string {
  if (/[.!?؟。！？।]$/u.test(text)) return capitalised(text);
  const stop = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u.test(text)
    ? '。'
    : /\p{Script=Devanagari}$/u.test(text)
      ? '।'
      : '.';
  return `${capitalised(text)}${stop}`;
}

/**
 * The hidden preview line: the first sentence of the first paragraph, without its greeting, or the
 * text above a code. Never the code.
 */
function previewOf(lead: Filled | undefined, heading: string): string {
  if (lead === undefined) return heading;
  if (lead.part.type === 'code') return asSentence(lead.text.replace(/\s*[:：]$/u, ''));
  const first = lead.text.split(/(?<=[.!?؟।])\s+(?!\p{Ll})|(?<=[。！？])/u)[0]!;
  const greeting = 'greeting' in lead.part && lead.part.greeting === true;
  return capitalised(greeting ? first.replace(/^[^:：]{1,24}[:：]\s*/u, '') : first);
}

/** Adds a "label, value" row to the table before it, or starts one. */
function pushRow(blocks: MailBlock[], label: string, value: string): void {
  const last = blocks.at(-1);
  const rows = [...(last?.kind === 'facts' ? last.rows : []), { label, value }];
  if (last?.kind === 'facts') blocks.pop();
  blocks.push({ kind: 'facts', rows });
}

/** The document the layout shows (email standard section 4), built from the parts' types alone. */
function documentOf(texts: MailTexts, entries: readonly Filled[], subject: string): MailDocument {
  const blocks: MailBlock[] = [];
  const actions: MailAction[] = [];
  const smallPrint: string[] = [];
  let footerLine: string | null = null;
  entries.forEach((entry, index) => {
    const next = entries[index + 1];
    if (!('value' in entry)) {
      const { text } = entry;
      switch (entry.part.type) {
        case 'paragraph':
          // A value may have line breaks (a reason somebody typed): each line is a paragraph, never read.
          text
            .split('\n')
            .map((line) => line.trim())
            .filter((line) => line !== '')
            .forEach((line, at) => {
              pushParagraph(blocks, line, at === 0 ? entry.part.gap : undefined);
            });
          break;
        case 'info':
        case 'security':
          blocks.push({ kind: 'notice', tone: entry.part.type, text });
          break;
        case 'detail':
          blocks.push({ kind: 'detail', text });
          break;
        case 'row': {
          // Its first colon, of any script, ends the label.
          const [label, words] = text.split(/[:：]\s*(.*)/su);
          if (label === undefined || !words) blocks.push({ kind: 'paragraph', text });
          else pushRow(blocks, label.trim(), words);
          break;
        }
        case 'small-print':
          smallPrint.push(text);
          break;
        case 'footer-line':
          footerLine = text;
          break;
        // Subject and heading stand outside the content; a note is shown with the part before it.
        default:
          break;
      }
      return;
    }
    const { text: label, value } = entry;
    switch (entry.part.type) {
      case 'fact':
        pushRow(blocks, label, value);
        break;
      case 'items': {
        const lines = value.split('\n').filter((line) => line.trim() !== '');
        blocks.push({ kind: 'items', label, items: lines.map(itemOf) });
        break;
      }
      case 'amount': {
        const note = noteOf(next, 'amount-note');
        blocks.push({ kind: 'amount', label, amount: value, notes: note ? [note.text] : [] });
        break;
      }
      case 'count': {
        const note = noteOf(next, 'count-note');
        blocks.push({ kind: 'count', label, count: value, ...(note ? { note: note.text } : {}) });
        break;
      }
      case 'code':
        blocks.push(
          { kind: 'paragraph', text: entry.part.apart ? label : `${label}:` },
          { kind: 'code', code: value },
        );
        break;
      case 'button': {
        const note = noteOf(next, 'button-note');
        actions.push({ label, url: value, ...(note ? { note: asSentence(note.text) } : {}) });
        break;
      }
    }
  });
  const heading = entries.find(({ part }) => part.type === 'heading')?.text ?? subject;
  return {
    family: texts.family,
    heading,
    preheader: previewOf(
      entries.find(({ part }) => part.type === 'paragraph' || part.type === 'code'),
      heading,
    ),
    blocks,
    actions,
    smallPrint,
    footerLine,
    marketingFooter: null,
    body: plainTextOf(entries.filter(({ part }) => part.type !== 'footer-line')).trim(),
  };
}

/**
 * Composes a mail. `values` fills the slots of the texts and of the value parts; an optional part
 * without its value is left out. `translated` is used only when it has every part. `mailId` is
 * the mail's {@link mailKey}.
 */
export function composeMail(
  mailId: string,
  texts: MailTexts,
  values: Readonly<Record<string, string>>,
  translated?: PartTexts,
): ComposedParts {
  const own = translatedTexts(mailId, texts.parts, translated);
  const entries = texts.parts.flatMap((part, index): Filled[] => {
    const text = fillSlots(part, own?.[index] ?? part.text, values);
    if (!isValuePart(part)) return isLeftOut(part, values) ? [] : [{ part, text }];
    const value = Object.hasOwn(values, part.value) ? values[part.value]! : '';
    if (value === '' && part.optional === true) return [];
    // A value that was forgotten stays visible, so a test catches it.
    return [{ part, text, value: Object.hasOwn(values, part.value) ? value : `{${part.value}}` }];
  });
  const subject = oneLine(entries.find(({ part }) => part.type === 'subject')?.text ?? '');
  return {
    subject,
    text: plainTextOf(entries),
    document: documentOf(texts, entries, subject),
    translated: own !== null,
  };
}

/**
 * A marketing mail's document with the lines of its footer (consent, unsubscribe, contact). `footer`
 * is the footer's plain text, which starts with the separator line `--`.
 */
export function withFooterLines(document: MailDocument, footer: string): MailDocument {
  const lines = footer
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && line !== '--');
  return { ...document, marketingFooter: lines };
}
