import type { MailFamily } from './email-tokens';

/**
 * A mail as the parts of the Mondapac email standard v1.0 (section 4, components C3 to C12): built
 * from its typed parts (`texts/compose-mail.ts`), or, for a mail without typed parts yet and for a
 * campaign email, read from the platform's composed plain text by the mapping rules of section 5. The platform's
 * words are the content: nothing is added, reworded or dropped; the parts only arrange them.
 */
export type MailBlock =
  /** A plain paragraph (S5 lead and further paragraphs). */
  | { readonly kind: 'paragraph'; readonly text: string }
  /** C4: "Label: value" rows. */
  | { readonly kind: 'facts'; readonly rows: readonly { label: string; value: string }[] }
  /** C5: the "Items:" list; `quantity` when the line ends with "x <n>"; `label` when not "Items". */
  | {
      readonly kind: 'items';
      readonly label?: string;
      readonly items: readonly { name: string; quantity?: string }[];
    }
  /** C6: "Refunded…: <amount>" and the refund-to-card sentences under it. */
  | {
      readonly kind: 'amount';
      readonly label: string;
      readonly amount: string;
      readonly notes: readonly string[];
    }
  /** C7: a line that is only the sign-in code, exactly as sent. */
  | { readonly kind: 'code'; readonly code: string }
  /** C8: "Items in your cart: <n>" and the line after it. */
  | {
      readonly kind: 'count';
      readonly label: string;
      readonly count: string;
      readonly note?: string;
    }
  /** C9: a condition or side fact (info) or a "never share / if this wasn't you" line (security). */
  | { readonly kind: 'notice'; readonly tone: 'info' | 'security'; readonly text: string }
  /** C11 inside the content: "requested on {time}" details. */
  | { readonly kind: 'detail'; readonly text: string };

/** C10: the action. The first is the primary button; any further one is secondary. */
export interface MailAction {
  readonly label: string;
  readonly url: string;
  readonly note?: string;
  /**
   * The link of a delivery company's tracking page. Only a typed part sets it, never a text that is read,
   * and only then may the link leave the Market's own origins (`MailLayoutSettings.trackingHosts`).
   */
  readonly tracking?: true;
}

export interface MailDocument {
  readonly family: MailFamily;
  /** S4: the platform's heading, verbatim. */
  readonly heading: string;
  /** The hidden preview line: the lead sentence (section 9). Never a code, URL or amount slot. */
  readonly preheader: string;
  readonly blocks: readonly MailBlock[];
  readonly actions: readonly MailAction[];
  /** S8 (C11): the account line and "ignore this", in that order. */
  readonly smallPrint: readonly string[];
  /** S9: the platform's footer line ("This is an automatic message…"), when the text has one. */
  readonly footerLine: string | null;
  /** S9, marketing variant: the platform's marketing footer lines (consent, unsubscribe, contact). */
  readonly marketingFooter: readonly string[] | null;
  /** The platform's text without its footer line and marketing footer: the plain-text body. */
  readonly body: string;
}

/** The separator line the marketing footer starts with (`notifications` `marketing-footer`). */
const MARKETING_SEPARATOR = '--';
const FOOTER_LINE = /^This is an automatic message\b/;
const URL_LINE = /^https?:\/\/\S+$/;
const LABELLED_URL = /^([^:]{1,60}):\s+(https?:\/\/\S+)$/;
const SIGN_IN_NOTE = /^(.*?)\s*\(you will be asked to sign in\)$/i;
const ITEM_LINE = /^-?\s*(.+?)\s+[x×]\s+(\d+)$/;
const ITEMS_HEADING = /^Items:$/;
const CART_COUNT = /^(Items in your cart):\s*(.+)$/;
const REFUND_AMOUNT = /^(Refunded[^:]*):\s*(.+)$/;
const FACT = /^([A-Z][^:.!?]{0,40}):\s+(.+)$/;
const CODE_LINE = /^(?=.*\d)[A-Z0-9][A-Z0-9 -]{2,14}[A-Z0-9]$/;
/** Openers that are part of a sentence, never a "Label: value" row. */
const NOT_A_LABEL = new Set(['Good news', 'Sorry', 'Note', 'Reason']);
const SECURITY =
  /never share|do not share|don't share|if this wasn't you|if this was not you|straight away/i;
const INFO_START = /^(If |From now on|Until )/;
const SMALL_PRINT_START =
  /^(This email is about your|If you didn't ask for this|If you did not ask for this|This is not a tax invoice)/;
const REFUND_NOTE_START = /^(The refund goes back|Your bank )/;
const DETAIL = /\brequested on\b/i;

/** Splits a line into sentences, keeping each sentence's own punctuation. */
function sentences(line: string): string[] {
  return line.split(/(?<=[.!?])\s+(?=[A-Z"'(])/u).filter((part) => part.length > 0);
}

/** The lead's first sentence as a preview line: "Good news: a seller…" -> "A seller…". */
function preheaderOf(lead: string | undefined, heading: string): string {
  if (lead === undefined) return heading;
  const first = sentences(lead)[0] ?? lead;
  const bare = first.replace(/^(Good news|Sorry):\s*/u, '').replace(/:$/u, '.');
  return bare.charAt(0).toUpperCase() + bare.slice(1);
}

/**
 * Reads a composed plain-text mail into the standard's parts (section 5, rules 1 to 11, in
 * order). `subject` is the heading of a text that has none. A text that fits none of the special rules becomes plain paragraphs, so every word the
 * platform wrote still reaches the reader.
 */
export function readMailText(text: string, family: MailFamily, subject = ''): MailDocument {
  const normalised = text.replace(/\r\n?/gu, '\n').trimEnd();
  const allLines = normalised.split('\n');
  const separator = allLines.findIndex((line) => line.trim() === MARKETING_SEPARATOR);
  const marketingFooter =
    separator < 0
      ? null
      : allLines
          .slice(separator + 1)
          .map((line) => line.trim())
          .filter((line) => line.length > 0);
  let bodyLines = separator < 0 ? allLines : allLines.slice(0, separator);

  // The platform's footer line goes to the footer (rule 10).
  let footerLine: string | null = null;
  const lastFilled = [...bodyLines].reverse().findIndex((line) => line.trim().length > 0);
  if (lastFilled >= 0) {
    const index = bodyLines.length - 1 - lastFilled;
    const candidate = bodyLines[index]!.trim();
    if (FOOTER_LINE.test(candidate)) {
      footerLine = candidate;
      bodyLines = bodyLines.slice(0, index);
    }
  }
  const body = bodyLines.join('\n').trim();

  // Paragraphs of lines; the first line of the first paragraph is the heading (rule 1).
  const paragraphs = body
    .split(/\n\s*\n/u)
    .map((paragraph) =>
      paragraph
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0),
    )
    .filter((paragraph) => paragraph.length > 0);
  // A text that opens with a sentence ("You asked for…", "Hi Sam,") has no heading of its own:
  // the platform's subject is the heading then, and the first line stays in the content.
  const first = paragraphs[0]?.[0] ?? '';
  const opensWithHeading = first !== '' && !/[.,:;!?]$/u.test(first);
  const heading = opensWithHeading || subject === '' ? first : subject;
  if (paragraphs[0] !== undefined && (opensWithHeading || subject === '')) {
    paragraphs[0] = paragraphs[0].slice(1);
  }

  const blocks: MailBlock[] = [];
  const actions: MailAction[] = [];
  const smallPrint: string[] = [];
  let lead: string | undefined;
  let pendingAmount: { label: string; amount: string; notes: string[] } | null = null;
  let previousEndsWithColon = false;

  const pushFact = (label: string, value: string): void => {
    const last = blocks.at(-1);
    if (last?.kind === 'facts') {
      blocks[blocks.length - 1] = { kind: 'facts', rows: [...last.rows, { label, value }] };
    } else {
      blocks.push({ kind: 'facts', rows: [{ label, value }] });
    }
  };

  const pushPlain = (rest: string): void => {
    if (INFO_START.test(rest)) {
      blocks.push({ kind: 'notice', tone: 'info', text: rest });
    } else {
      lead ??= rest;
      blocks.push({ kind: 'paragraph', text: rest });
    }
  };

  const pushProse = (line: string): void => {
    if (SMALL_PRINT_START.test(line)) {
      smallPrint.push(line);
      return;
    }
    let parts = sentences(line);
    // The refund-to-card sentences go under the amount (C6).
    if (pendingAmount !== null) {
      while (parts.length > 0 && REFUND_NOTE_START.test(parts[0]!)) {
        pendingAmount.notes.push(parts.shift()!);
      }
      pendingAmount = null;
    }
    // "requested on {time}" details are small print (C11), in place.
    const lastDetail = parts.findLastIndex((part) => DETAIL.test(part));
    if (lastDetail >= 0) {
      blocks.push({ kind: 'detail', text: parts.slice(0, lastDetail + 1).join(' ') });
      parts = parts.slice(lastDetail + 1);
    }
    if (parts.length === 0) return;
    // Only the security sentences are the C7 notice; the facts before them stay prose.
    const firstSecurity = parts.findIndex((part) => SECURITY.test(part));
    const security = firstSecurity >= 0 ? parts.slice(firstSecurity).join(' ') : null;
    if (firstSecurity >= 0) parts = parts.slice(0, firstSecurity);
    if (parts.length > 0) pushPlain(parts.join(' '));
    if (security !== null) blocks.push({ kind: 'notice', tone: 'security', text: security });
  };

  for (const paragraph of paragraphs) {
    for (let index = 0; index < paragraph.length; index += 1) {
      const line = paragraph[index]!;
      const next = paragraph[index + 1];
      const endsWithColon = line.endsWith(':');

      // Rule 4: "Items:" and the lines after it in the paragraph.
      if (ITEMS_HEADING.test(line)) {
        const items = paragraph.slice(index + 1).map((itemLine) => {
          const match = ITEM_LINE.exec(itemLine);
          return match === null
            ? { name: itemLine.replace(/^-\s*/u, '') }
            : { name: match[1]!, quantity: match[2]! };
        });
        blocks.push({ kind: 'items', items });
        index = paragraph.length;
        previousEndsWithColon = false;
        continue;
      }
      // Rule 5: "Items in your cart: n" and the line beside it.
      const count = CART_COUNT.exec(line);
      if (count !== null) {
        const note = next !== undefined && !URL_LINE.test(next) ? next : undefined;
        blocks.push({
          kind: 'count',
          label: count[1]!,
          count: count[2]!,
          ...(note === undefined ? {} : { note }),
        });
        if (note !== undefined) index += 1;
        previousEndsWithColon = false;
        continue;
      }
      // Rule 7: "View your … (you will be asked to sign in):" + URL, and "Label: URL".
      if (endsWithColon && next !== undefined && URL_LINE.test(next)) {
        const label = line.slice(0, -1).trim();
        const signIn = SIGN_IN_NOTE.exec(label);
        actions.push(
          signIn === null
            ? { label, url: next }
            : { label: signIn[1]!, url: next, note: 'You will be asked to sign in.' },
        );
        index += 1;
        previousEndsWithColon = false;
        continue;
      }
      const labelled = LABELLED_URL.exec(line);
      if (labelled !== null) {
        actions.push({ label: labelled[1]!.trim(), url: labelled[2]! });
        previousEndsWithColon = false;
        continue;
      }
      // Rule 6: a line that is only the code, after the line that introduces it.
      if (previousEndsWithColon && CODE_LINE.test(line)) {
        blocks.push({ kind: 'code', code: line });
        previousEndsWithColon = false;
        continue;
      }
      // Rule 3: "Refunded…: amount" (C6), then "Label: value" rows (C4).
      const refund = REFUND_AMOUNT.exec(line);
      if (refund !== null) {
        pendingAmount = { label: refund[1]!, amount: refund[2]!, notes: [] };
        blocks.push({
          kind: 'amount',
          label: pendingAmount.label,
          amount: pendingAmount.amount,
          notes: pendingAmount.notes,
        });
        previousEndsWithColon = false;
        continue;
      }
      const fact = FACT.exec(line);
      if (
        fact !== null &&
        !NOT_A_LABEL.has(fact[1]!) &&
        !/[.!?]$/u.test(fact[2]!) &&
        !URL_LINE.test(fact[2]!)
      ) {
        pushFact(fact[1]!, fact[2]!);
        previousEndsWithColon = false;
        continue;
      }
      // Rules 2, 8, 9, 10: prose.
      pushProse(line);
      previousEndsWithColon = endsWithColon;
    }
  }

  return {
    family,
    heading,
    preheader: preheaderOf(lead, heading),
    blocks,
    actions,
    smallPrint,
    footerLine,
    marketingFooter,
    body,
  };
}
