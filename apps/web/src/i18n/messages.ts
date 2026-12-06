import en from '../../messages/en.json';
import { readCatalogue } from './catalogue-source.ts';
import { DEFAULT_LOCALE } from './locale.ts';

type Messages = Record<string, unknown>;

const isTree = (value: unknown): value is Messages =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The catalogue over the English one, key by key: a message not yet translated reads in English. */
function overlay(base: Messages, over: Messages): Messages {
  const out: Messages = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const current = out[key];
    out[key] = isTree(value) && isTree(current) ? overlay(current, value) : value;
  }
  return out;
}

const UNSAFE_SEGMENTS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * The catalogue's dotted keys (`header.search`) as the message tree next-intl reads. A key with an
 * empty or prototype-polluting segment, or one that would sit under a text, is dropped.
 */
export function nestMessages(flat: Readonly<Record<string, string>>): Messages {
  const root: Messages = {};
  for (const [key, text] of Object.entries(flat)) {
    const path = key.split('.');
    if (path.some((segment) => segment === '' || UNSAFE_SEGMENTS.has(segment))) continue;
    let node = root;
    let blocked = false;
    for (const segment of path.slice(0, -1)) {
      const next = Object.hasOwn(node, segment) ? node[segment] : undefined;
      if (next === undefined) {
        const created: Messages = {};
        node[segment] = created;
        node = created;
      } else if (isTree(next)) node = next;
      else {
        blocked = true;
        break;
      }
    }
    const last = path[path.length - 1] as string;
    if (!blocked && !(Object.hasOwn(node, last) && isTree(node[last]))) node[last] = text;
  }
  return root;
}

/** The Market's published catalogue of a language, as a message tree; throws when it has none. */
const fromApi = async (locale: string): Promise<Messages> => {
  const flat = await readCatalogue(locale);
  if (flat === null) throw new Error(`no catalogue for ${locale}`);
  return nestMessages(flat);
};

/** A staff preview's saved texts over the English catalogue (ADR-0057 decision 10). */
export function previewMessages(flat: Readonly<Record<string, string>>): Messages {
  return overlay(en, nestMessages(flat));
}

/** The language's catalogue over the English one; English when it has none. */
export async function loadMessages(
  locale: string,
  load: (locale: string) => Promise<Messages> = fromApi,
): Promise<Messages> {
  if (locale === DEFAULT_LOCALE) return en;
  try {
    return overlay(en, await load(locale));
  } catch {
    return en;
  }
}
