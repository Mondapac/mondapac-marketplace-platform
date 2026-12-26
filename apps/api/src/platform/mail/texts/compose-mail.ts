import { fingerprintOf } from '@mondapac/translation-kit';
import type { MailAction, MailBlock, MailDocument } from '../layout/mail-document';
import type { MailPart, MailPhrase, MailTexts, TextPart, ValuePart } from './mail-parts';

// Composes a mail from its typed parts (email texts plan PR 0.1): the subject, the plain text and
// the document the layout shows. Pure. What a part looks like comes from its type; no word of a text
// is ever read for it, so a translated mail is laid out like the English one. The one exception is a row
// the platform writes (`rows`): its shape "Label: value" makes it a fact.

/** Texts of a language by translation key ({@link partKey}). */
export type PartTexts = Readonly<Record<string, string>>;

/** The translations of a language, each with the English it was written or approved for. */
export interface FollowedTexts {
  readonly messages: PartTexts;
  /** The fingerprint of that English, by the same key. */
  readonly follows: PartTexts;
}

/** The value of each slot; from the phrases' texts, when the mail has phrases. */
export type MailValues =
  | Readonly<Record<string, string>>
  | ((phrases: Readonly<Record<string, string>>) => Readonly<Record<string, string>>);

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

/** The translation key of a part, or of a phrase; `mail` is the mail's {@link mailKey}. */
export const partKey = (mail: string, part: Pick<MailPart, 'id' | 'key'>): string =>
  part.key ?? `${mail}.${part.id}`;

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
export function keepsSlots({ slots }: MailPhrase, text: string): boolean {
  const used = [...text.matchAll(SLOT)].map(([, name]) => name!);
  return (
    used.every((name) => slots?.allowed.includes(name)) &&
    (slots?.required ?? []).every((name) => used.includes(name))
  );
}

/**
 * The translated text of every part and phrase by its id, or null when one of them is missing, blank, has
 * other slots than it may or follows other English than the mail has: the whole mail is then in English, so
 * a mail never mixes two languages, and never says something else than the English in force.
 */
function translatedTexts(
  mailId: string,
  { parts, phrases = [] }: MailTexts,
  translated: FollowedTexts | undefined,
): ReadonlyMap<string, string> | null {
  if (translated === undefined) return null;
  const texts = new Map<string, string>();
  for (const part of [...parts, ...phrases]) {
    const key = partKey(mailId, part);
    const { messages, follows } = translated;
    const text = Object.hasOwn(messages, key) ? oneLine(messages[key]!) : '';
    if (text === '' || !keepsSlots(part, text)) return null;
    if (!Object.hasOwn(follows, key) || follows[key] !== fingerprintOf(part.text)) return null;
    texts.set(part.id, text);
  }
  return texts;
}

/** A part with the words and the value it has in this mail. */
type Filled =
  | { readonly part: TextPart; readonly text: string; readonly rows?: string }
  | { readonly part: ValuePart; readonly text: string; readonly value: string };

/** The next part when it is the note of this one. */
const noteOf = (next: Filled | undefined, type: TextPart['type']): Filled | null =>
  next?.part.type === type ? next : null;

/** The lines a part takes in the plain text. A button's note stands in its label's line. */
function plainOf(entry: Filled, next: Filled | undefined): string {
  if (!('value' in entry)) {
    return entry.rows === undefined ? entry.text : `${entry.text}\n\n${entry.rows}`;
  }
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

/** A row that opens with a short label: a capital, or a letter of a script that has no capitals. */
const FACT_ROW = /^([\p{Lu}\p{Lo}][^:：.!?]{0,40})(?::\s+|：\s*)(.*[^.!?])$/u;

/** Adds a fact to the facts just before it, or starts new ones. */
function pushFact(blocks: MailBlock[], label: string, value: string): void {
  const last = blocks.at(-1);
  const rows = [...(last?.kind === 'facts' ? last.rows : []), { label, value }];
  if (last?.kind === 'facts') blocks.pop();
  blocks.push({ kind: 'facts', rows });
}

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

function pushRow(blocks: MailBlock[], row: string): void {
  const fact = FACT_ROW.exec(row);
  if (fact === null) blocks.push({ kind: 'paragraph', text: row });
  else pushFact(blocks, fact[1]!, fact[2]!);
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
  const first = lead.text.split(/(?<=[.!?؟।])\s+(?=[\p{Lu}\p{Lo}"'(«“])|(?<=[。！？])/u)[0]!;
  const greeting = 'greeting' in lead.part && lead.part.greeting === true;
  return capitalised(greeting ? first.replace(/^[^:：]{1,24}[:：]\s*/u, '') : first);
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
          else pushFact(blocks, label.trim(), words);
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
      for (const row of entry.rows?.split('\n') ?? []) pushRow(blocks, row);
      return;
    }
    const { text: label, value } = entry;
    switch (entry.part.type) {
      case 'fact':
        pushFact(blocks, label, value);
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
        actions.push({
          label,
          url: value,
          ...(note ? { note: asSentence(note.text) } : {}),
          ...(entry.part.tracking === true ? { tracking: true } : {}),
        });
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
 * without its value is left out. `translated` is used only when it has every part and phrase, each for the
 * English of `texts`. A
 * mail with phrases gives `values` as a function: it gets their texts, by id, in the mail's language.
 * `mailId` is the mail's {@link mailKey}.
 */
export function composeMail(
  mailId: string,
  texts: MailTexts,
  given: MailValues,
  translated?: FollowedTexts,
): ComposedParts {
  const own = translatedTexts(mailId, texts, translated);
  const wordOf = ({ id, text }: MailPhrase): string => own?.get(id) ?? text;
  const values =
    typeof given === 'function'
      ? given(
          Object.fromEntries((texts.phrases ?? []).map((phrase) => [phrase.id, wordOf(phrase)])),
        )
      : given;
  // A value that was forgotten stays visible, so a test catches it.
  const valueOf = (slot: string): string =>
    Object.hasOwn(values, slot) ? values[slot]! : `{${slot}}`;
  const entries = texts.parts.flatMap((part): Filled[] => {
    const text = fillSlots(part, wordOf(part), values);
    if (!isValuePart(part)) {
      if (isLeftOut(part, values)) return [];
      return [{ part, text, ...(part.rows === undefined ? {} : { rows: valueOf(part.rows) }) }];
    }
    if (part.optional === true && (!Object.hasOwn(values, part.value) || values[part.value] === ''))
      return [];
    return [{ part, text, value: valueOf(part.value) }];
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
    .split(/\r\n?|\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== '' && line !== '--');
  return { ...document, marketingFooter: lines };
}
