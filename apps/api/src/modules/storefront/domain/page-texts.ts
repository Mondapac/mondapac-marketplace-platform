import { text, type Problems } from './fields';
import { MARKUP } from './link-fields';
import type { ModuleConfig } from './modules';
import { MAX_SECTION_TITLE, type ServedSection } from './layout';
import type { ServedSlot } from './placements';

// The words of a published page as translatable texts (information pages: footer pages phase 0,
// PR 3; the home page, landing pages and section titles: page editor PR 5.1).
// Each heading, paragraph, list item, FAQ question and answer, image-text heading, body and button
// label is one text, keyed `<prefix><placement id>.<path>`; the prefix is `page.<page>.`, or
// `legal.<page>.` for a legal page, whose every translation a second person approves (languages'
// legal key rule). A paragraph keeps its links as numbered tags (`<l0>returns policy</l0>`) so a
// translator can move them inside the sentence but cannot add, drop or re-point one: the address
// stays the English one. The English is written in the ICU message syntax the translation checks
// read, with `'`, `{`, `}`, `<` and `>` quoted, so any admin text is a valid message. Pure.

/** One text span of a paragraph, as a module config holds it. */
export interface Span {
  readonly text: string;
  readonly href?: string;
}

/** One translatable text: its key and its English. */
export interface PageText {
  readonly key: string;
  readonly english: string;
}

/** The key prefix of a page's texts. */
export const pageTextPrefix = (pageKey: string, legal: boolean): string =>
  `${legal ? 'legal' : 'page'}.${pageKey}.`;

/**
 * The key prefix of a landing page's texts. A landing page has no system key, so its id names it;
 * `l-` keeps the name starting with a letter, as the key rule asks (a slug can change, the id not).
 */
export const landingTextPrefix = (pageId: string): string => `page.l-${pageId}.`;

/** The key of a section's title: from the section's stable id, so moving a section keeps it. */
export const sectionTitleKey = (prefix: string, sectionId: string): string =>
  `${prefix}section.${sectionId}.title`;

const QUOTED = /[{}<>]/gu;

/** A literal text as an ICU message: apostrophes doubled, syntax characters quoted. */
export function icuLiteral(text: string): string {
  return text.replace(/'/gu, "''").replace(QUOTED, (ch) => `'${ch}'`);
}

const spansOf = (value: unknown): readonly Span[] | null => {
  if (!Array.isArray(value) || value.length === 0) return null;
  const out: Span[] = [];
  for (const entry of value) {
    const text = (entry as { text?: unknown } | null)?.text;
    const href = (entry as { href?: unknown } | null)?.href;
    if (typeof text !== 'string') return null;
    out.push(typeof href === 'string' ? { text, href } : { text });
  }
  return out;
};

/** Punctuation that sits against the word before it: no space before a span that starts with it. */
const CLOSING = /^[.,;:!?…)\]»،؛؟]/u;

/**
 * A paragraph's spans as one message: a linked span becomes `<lN>…</lN>`, N its position. Spans
 * are stored trimmed, so they are joined with a space, as the buyer site draws them, except before
 * closing punctuation.
 */
export function spansMessage(spans: readonly Span[]): string {
  return spans
    .map((span, index) => {
      const part =
        span.href === undefined
          ? icuLiteral(span.text)
          : `<l${index}>${icuLiteral(span.text)}</l${index}>`;
      return index === 0 || CLOSING.test(span.text) ? part : ` ${part}`;
    })
    .join('');
}

type Piece = { readonly text: string; readonly tag: string | null };

/**
 * Reads a translated message back into plain pieces: quoting undone, each piece with the tag it
 * sits in (the innermost one). Null for anything else, such as a placeholder, an unclosed tag or a
 * closing tag that does not match: the caller then keeps the English.
 */
export function readMessage(message: string): readonly Piece[] | null {
  const pieces: Piece[] = [];
  const open: string[] = [];
  let buffer = '';
  const flush = () => {
    if (buffer === '') return;
    pieces.push({ text: buffer, tag: open.at(-1) ?? null });
    buffer = '';
  };
  let i = 0;
  while (i < message.length) {
    const ch = message[i] as string;
    if (ch === "'") {
      const next = message[i + 1];
      if (next === "'") {
        buffer += "'";
        i += 2;
        continue;
      }
      if (next === '{' || next === '}' || next === '<' || next === '>') {
        i += 1;
        while (i < message.length) {
          if (message[i] === "'") {
            if (message[i + 1] === "'") {
              buffer += "'";
              i += 2;
              continue;
            }
            i += 1;
            break;
          }
          buffer += message[i];
          i += 1;
        }
        continue;
      }
      buffer += ch;
      i += 1;
      continue;
    }
    if (ch === '{' || ch === '}') return null;
    if (ch === '<') {
      const close = /^<\/([A-Za-z][A-Za-z0-9_-]*)>/u.exec(message.slice(i));
      if (close !== null) {
        if (open.at(-1) !== close[1]) return null;
        flush();
        open.pop();
        i += close[0].length;
        continue;
      }
      const start = /^<([A-Za-z][A-Za-z0-9_-]*)>/u.exec(message.slice(i));
      if (start !== null) {
        flush();
        open.push(start[1] as string);
        i += start[0].length;
        continue;
      }
      if (/^<[A-Za-z!?/]/u.test(message.slice(i))) return null;
    }
    buffer += ch;
    i += 1;
  }
  if (open.length > 0) return null;
  flush();
  return pieces;
}

/** A message read as plain text (headings, questions, labels): null when it carries any tag. */
export function plainOf(message: string): string | null {
  const pieces = readMessage(message);
  if (pieces === null || pieces.some((piece) => piece.tag !== null)) return null;
  return pieces.map((piece) => piece.text).join('');
}

/** A translation may be this many times as long as its field allows in English. */
const TRANSLATION_ROOM = 2;

/**
 * The words a buyer reads for one plain text of the footer or a menu: its translation when that
 * meets the checks of the English it replaces (no hidden characters, no markup, NFC), with room
 * for longer languages; otherwise the English.
 */
export function wordsOf(
  translated: Readonly<Record<string, string>> | null,
  key: string,
  english: string,
  max: number,
): string {
  const message = translated?.[key];
  if (message === undefined) return english;
  const plainText = plainOf(message);
  if (plainText === null) return english;
  const problems: Problems = [];
  const checked = text(problems, key, plainText, max * TRANSLATION_ROOM);
  return checked === null || problems.length > 0 || MARKUP.test(checked) ? english : checked;
}

/**
 * A translated paragraph as spans: a piece inside `<lN>` takes the address of English span N.
 * Null when the message cannot be read or names a tag the English does not link: the English stays.
 */
export function spansFrom(message: string, english: readonly Span[]): Span[] | null {
  const pieces = readMessage(message);
  if (pieces === null) return null;
  const out: Span[] = [];
  for (const piece of pieces) {
    // Spans are kept trimmed, like the ones an admin saves; the site puts the spaces back.
    const text = piece.text.trim();
    if (piece.tag === null) {
      if (text !== '') out.push({ text });
      continue;
    }
    const found = /^l(\d{1,2})$/u.exec(piece.tag);
    const href = found === null ? undefined : english[Number(found[1])]?.href;
    if (href === undefined || text === '') return null;
    out.push({ text, href });
  }
  return out.length === 0 ? null : out;
}

type Unit =
  | { readonly path: string; readonly kind: 'plain'; readonly english: string }
  | { readonly path: string; readonly kind: 'spans'; readonly english: readonly Span[] };

/** Modules whose only text is an optional title above them. */
const TITLED_MODULES: ReadonlySet<string> = new Set([
  'product-shelf',
  'category-circles',
  'sellers-near-you',
  'plan-comparison',
  'plan-calculator',
]);

/** The translatable units of one module config, with the path each is keyed by. */
function unitsOf(module: string, config: ModuleConfig): Unit[] {
  const units: Unit[] = [];
  const plain = (path: string, value: unknown) => {
    if (typeof value === 'string' && value.trim() !== '') {
      units.push({ path, kind: 'plain', english: value });
    }
  };
  const spans = (path: string, value: unknown) => {
    const found = spansOf(value);
    if (found !== null) units.push({ path, kind: 'spans', english: found });
  };
  if (module === 'banner') {
    plain('title', config.title);
    plain('subtitle', config.subtitle);
    plain('cta', config.ctaLabel);
  } else if (module === 'info-strip') {
    const items = Array.isArray(config.items) ? (config.items as unknown[]) : [];
    items.forEach((raw, index) => plain(`i${index}`, (raw as { text?: unknown } | null)?.text));
  } else if (module === 'tiles') {
    const items = Array.isArray(config.items) ? (config.items as unknown[]) : [];
    items.forEach((raw, index) => plain(`t${index}`, (raw as { title?: unknown } | null)?.title));
  } else if (TITLED_MODULES.has(module)) {
    plain('title', config.title);
  } else if (module === 'plan-cards') {
    plain('title', config.title);
    plain('cta', config.ctaLabel);
  } else if (module === 'my-membership') {
    plain('title', config.title);
    plain('out', config.signedOutText);
    plain('in', config.signedInText);
  } else if (module === 'text-block') {
    const blocks = Array.isArray(config.blocks) ? (config.blocks as unknown[]) : [];
    blocks.forEach((raw, index) => {
      const block = (raw ?? {}) as Record<string, unknown>;
      if (block.type === 'heading') plain(`b${index}`, block.text);
      else if (block.type === 'paragraph') spans(`b${index}`, block.spans);
      else if (block.type === 'list' && Array.isArray(block.items)) {
        (block.items as unknown[]).forEach((item, at) => spans(`b${index}.${at}`, item));
      }
    });
  } else if (module === 'image-text') {
    plain('heading', config.heading);
    spans('body', config.body);
    plain('cta', config.ctaLabel);
  } else if (module === 'faq') {
    plain('title', config.title);
    const items = Array.isArray(config.items) ? (config.items as unknown[]) : [];
    items.forEach((raw, index) => {
      const item = (raw ?? {}) as Record<string, unknown>;
      plain(`q${index}`, item.question);
      spans(`a${index}`, item.answer);
    });
  }
  return units;
}

const englishOf = (unit: Unit): string =>
  unit.kind === 'plain' ? icuLiteral(unit.english) : spansMessage(unit.english);

/** Every translatable text of a page's served layout, in page order; section titles come first. */
export function pageTextsOf(
  prefix: string,
  slots: readonly ServedSlot[],
  layout: Readonly<Record<string, readonly ServedSection[]>> | null = null,
): PageText[] {
  const out: PageText[] = [];
  for (const sections of Object.values(layout ?? {})) {
    for (const section of sections) {
      if (section.title !== null && section.title.trim() !== '') {
        out.push({ key: sectionTitleKey(prefix, section.id), english: icuLiteral(section.title) });
      }
    }
  }
  for (const slot of slots) {
    for (const placement of slot.modules) {
      for (const unit of unitsOf(placement.module, placement.config)) {
        out.push({ key: `${prefix}${placement.id}.${unit.path}`, english: englishOf(unit) });
      }
    }
  }
  return out;
}

/**
 * One module config with the translations of `texts` put in place: a text with no translation, or
 * one that cannot be read back, keeps its English. Only text fields change; links, images and every
 * setting stay the English config's.
 */
function translatedConfig(
  module: string,
  config: ModuleConfig,
  keyOf: (path: string) => string,
  texts: Readonly<Record<string, string>>,
): ModuleConfig {
  const plain = (path: string, english: unknown): unknown => {
    const message = texts[keyOf(path)];
    if (typeof english !== 'string' || message === undefined) return english;
    return plainOf(message) ?? english;
  };
  const spans = (path: string, english: unknown): unknown => {
    const message = texts[keyOf(path)];
    const found = spansOf(english);
    if (found === null || message === undefined) return english;
    return spansFrom(message, found) ?? english;
  };
  if (module === 'banner') {
    return {
      ...config,
      ...(config.title === undefined ? {} : { title: plain('title', config.title) }),
      ...(config.subtitle === undefined ? {} : { subtitle: plain('subtitle', config.subtitle) }),
      ...(config.ctaLabel === undefined ? {} : { ctaLabel: plain('cta', config.ctaLabel) }),
    };
  }
  if (module === 'info-strip' && Array.isArray(config.items)) {
    return {
      ...config,
      items: (config.items as unknown[]).map((raw, index) => {
        const item = (raw ?? {}) as Record<string, unknown>;
        return item.text === undefined ? item : { ...item, text: plain(`i${index}`, item.text) };
      }),
    };
  }
  if (module === 'tiles' && Array.isArray(config.items)) {
    return {
      ...config,
      items: (config.items as unknown[]).map((raw, index) => {
        const item = (raw ?? {}) as Record<string, unknown>;
        return item.title === undefined ? item : { ...item, title: plain(`t${index}`, item.title) };
      }),
    };
  }
  if (TITLED_MODULES.has(module)) {
    return config.title === undefined ? config : { ...config, title: plain('title', config.title) };
  }
  if (module === 'plan-cards') {
    return {
      ...config,
      ...(config.title === undefined ? {} : { title: plain('title', config.title) }),
      ...(config.ctaLabel === undefined ? {} : { ctaLabel: plain('cta', config.ctaLabel) }),
    };
  }
  if (module === 'my-membership') {
    return {
      ...config,
      ...(config.title === undefined ? {} : { title: plain('title', config.title) }),
      ...(config.signedOutText === undefined
        ? {}
        : { signedOutText: plain('out', config.signedOutText) }),
      ...(config.signedInText === undefined
        ? {}
        : { signedInText: plain('in', config.signedInText) }),
    };
  }
  if (module === 'text-block' && Array.isArray(config.blocks)) {
    const blocks = (config.blocks as unknown[]).map((raw, index) => {
      const block = (raw ?? {}) as Record<string, unknown>;
      if (block.type === 'heading') return { ...block, text: plain(`b${index}`, block.text) };
      if (block.type === 'paragraph') return { ...block, spans: spans(`b${index}`, block.spans) };
      if (block.type === 'list' && Array.isArray(block.items)) {
        return {
          ...block,
          items: (block.items as unknown[]).map((item, at) => spans(`b${index}.${at}`, item)),
        };
      }
      return block;
    });
    return { ...config, blocks };
  }
  if (module === 'image-text') {
    return {
      ...config,
      ...(config.heading === undefined ? {} : { heading: plain('heading', config.heading) }),
      ...(config.body === undefined ? {} : { body: spans('body', config.body) }),
      ...(config.ctaLabel === undefined ? {} : { ctaLabel: plain('cta', config.ctaLabel) }),
    };
  }
  if (module === 'faq') {
    const items = Array.isArray(config.items)
      ? (config.items as unknown[]).map((raw, index) => {
          const item = (raw ?? {}) as Record<string, unknown>;
          return {
            ...item,
            question: plain(`q${index}`, item.question),
            answer: spans(`a${index}`, item.answer),
          };
        })
      : config.items;
    return {
      ...config,
      ...(config.title === undefined ? {} : { title: plain('title', config.title) }),
      ...(items === undefined ? {} : { items }),
    };
  }
  return config;
}

/** The served layout with every translated text in place; the English where a text has none. */
export function translatedSlots(
  prefix: string,
  slots: readonly ServedSlot[],
  texts: Readonly<Record<string, string>>,
): ServedSlot[] {
  return slots.map((slot) => ({
    ...slot,
    modules: slot.modules.map((placement) => ({
      ...placement,
      config: translatedConfig(
        placement.module,
        placement.config,
        (path) => `${prefix}${placement.id}.${path}`,
        texts,
      ),
    })),
  }));
}

/**
 * The served sections with each translated title in place; the English where a title has no
 * Reviewed translation or one that cannot be read back. Ids, links and every setting stay.
 */
export function translatedLayout(
  prefix: string,
  layout: Readonly<Record<string, readonly ServedSection[]>>,
  texts: Readonly<Record<string, string>>,
): Record<string, readonly ServedSection[]> {
  return Object.fromEntries(
    Object.entries(layout).map(([slot, sections]) => [
      slot,
      sections.map((section) => {
        const message = texts[sectionTitleKey(prefix, section.id)];
        const title = message === undefined ? null : plainOf(message);
        // A title the site would refuse (empty, over the section limit) keeps its English.
        return title === null || title.trim() === '' || title.length > MAX_SECTION_TITLE
          ? section
          : { ...section, title };
      }),
    ]),
  );
}
