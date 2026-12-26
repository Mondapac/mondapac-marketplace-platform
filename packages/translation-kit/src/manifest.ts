import { fingerprintOf } from './fingerprint';

/** Where a text is shown: the buyer site, a buyer email, the admin panel or the seller panel. */
export const TRANSLATION_KINDS = ['site', 'email', 'admin', 'seller'] as const;
export type TranslationKind = (typeof TRANSLATION_KINDS)[number];

/** The kinds that are the texts of a panel: private, never in a buyer's catalogue. */
export const PANELS = ['admin', 'seller'] as const;
export type Panel = (typeof PANELS)[number];

/**
 * What a panel's keys start with in the catalogue. The panels and the site use the same names
 * (`common.save`), and a key is one key in the store. The site has its own `seller.*` texts, so the
 * prefix says `seller-panel`; `buildManifest` refuses a site or mail key under either prefix.
 */
export const PANEL_KEY_PREFIX: Readonly<Record<Panel, string>> = {
  admin: 'admin-panel.',
  seller: 'seller-panel.',
};

/** The panel a key belongs to, or null for a site, mail or page key. */
export const panelOfKey = (key: string): Panel | null =>
  PANELS.find((panel) => key.startsWith(PANEL_KEY_PREFIX[panel])) ?? null;

/** A text to translate: its key, its English and the English's fingerprint. */
export interface TranslatableText {
  readonly key: string;
  readonly english: string;
  readonly fingerprint: string;
}

/** One translatable text of the code. */
export interface ManifestKey extends TranslatableText {
  readonly kind: TranslationKind;
}

/**
 * The build-time key manifest (ADR-0057 decision 9): every translatable key of the release with
 * its English. `release` orders releases (the commit time in seconds); `hash` identifies the
 * content. Key sync only moves forward to a release newer than the one recorded.
 */
export interface Manifest {
  readonly release: number;
  readonly hash: string;
  readonly keys: readonly ManifestKey[];
}

/** Flattens nested messages into dotted keys; a non-string leaf is a fault of the source file. */
export function flattenMessages(tree: unknown, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (node: unknown, path: string): void => {
    if (typeof node === 'string') {
      out.set(path, node);
      return;
    }
    if (typeof node !== 'object' || node === null || Array.isArray(node)) {
      throw new Error(`translation source: ${path || '(root)'} is not a text or an object`);
    }
    for (const [name, child] of Object.entries(node)) {
      walk(child, path === '' ? name : `${path}.${name}`);
    }
  };
  walk(tree, prefix);
  return out;
}

const isTree = (node: unknown): node is Readonly<Record<string, unknown>> =>
  typeof node === 'object' && node !== null && !Array.isArray(node);

/** What a list or an object holds, by name: the items of a list are named 0, 1, 2 and so on. */
const childrenOf = (node: unknown, path: string): readonly (readonly [string, unknown])[] => {
  if (Array.isArray(node)) return node.map((item: unknown, index) => [String(index), item]);
  if (isTree(node)) return Object.entries(node);
  throw new Error(`translation source: ${path || '(root)'} is not a text, a list or an object`);
};

/**
 * Flattens a panel's messages. Unlike the site's they hold lists: item 0 of `help.steps` becomes
 * `help.steps.0`. `panelMessages` is the way back.
 */
export function flattenPanelMessages(tree: unknown): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (node: unknown, path: string): void => {
    if (typeof node === 'string') {
      out.set(path, node);
      return;
    }
    for (const [name, child] of childrenOf(node, path)) {
      if (name.includes('.')) throw new Error(`translation source: ${path}: ${name} has a dot`);
      walk(child, path === '' ? name : `${path}.${name}`);
    }
  };
  walk(tree, '');
  return out;
}

/**
 * A panel's messages in one language: the English tree with the translations put in. `texts` are
 * catalogue entries (their keys carry the panel's prefix) that may be shown. A text with no entry
 * stays English. A list is taken as a whole: when one of its texts has no entry, or an entry names
 * an item that the English list does not have, all of the list stays English, so a reader never
 * meets half a list or a step of an older one.
 */
export function panelMessages(
  panel: Panel,
  english: unknown,
  texts: ReadonlyMap<string, string>,
): unknown {
  const prefix = PANEL_KEY_PREFIX[panel];
  // The entries under each list, counted once: `texts` can hold tens of thousands.
  const lists = new Set<string>();
  const findLists = (node: unknown, path: string): void => {
    if (Array.isArray(node)) lists.add(path);
    else if (isTree(node))
      for (const [name, child] of Object.entries(node)) findLists(child, `${path}.${name}`);
  };
  findLists(english, '');
  const entriesInList = new Map<string, number>();
  for (const key of texts.keys()) {
    if (!key.startsWith(prefix)) continue;
    const path = `.${key.slice(prefix.length)}`;
    for (let dot = path.indexOf('.', 1); dot !== -1; dot = path.indexOf('.', dot + 1)) {
      const list = path.slice(0, dot);
      if (!lists.has(list)) continue;
      entriesInList.set(list, (entriesInList.get(list) ?? 0) + 1);
      break;
    }
  }
  const textAt = (path: string): string | undefined => texts.get(`${prefix}${path.slice(1)}`);

  /** The list in the language, or null when a text of it is missing. */
  const translatedList = (list: readonly unknown[], path: string): unknown => {
    let used = 0;
    let complete = true;
    const walk = (node: unknown, at: string): unknown => {
      if (typeof node === 'string') {
        const text = textAt(at);
        if (text === undefined) complete = false;
        else used += 1;
        return text;
      }
      if (Array.isArray(node)) return node.map((item: unknown, i) => walk(item, `${at}.${i}`));
      if (isTree(node)) {
        return Object.fromEntries(
          Object.entries(node).map(([name, child]) => [name, walk(child, `${at}.${name}`)]),
        );
      }
      return node;
    };
    const out = walk(list, path);
    return complete && used === (entriesInList.get(path) ?? 0) ? out : null;
  };

  const walk = (node: unknown, path: string): unknown => {
    if (typeof node === 'string') return textAt(path) ?? node;
    if (Array.isArray(node)) return translatedList(node, path) ?? node;
    if (isTree(node)) {
      return Object.fromEntries(
        Object.entries(node).map(([name, child]) => [name, walk(child, `${path}.${name}`)]),
      );
    }
    return node;
  };
  return walk(english, '');
}

export interface ManifestSources {
  /** Nested messages of the buyer site (`apps/web/messages/en.json`). */
  readonly site: unknown;
  /** Flat identity mail texts (`config/locales/en/identity.json`), customer and shared ones kept. */
  readonly identityMail: Readonly<Record<string, string>>;
  /**
   * Buyer-facing mails of `notifications`: one key per typed part (`notifications.<id>.<part>`), and
   * `notifications.<id>.subject|body` for a mail without parts.
   */
  readonly notifications: ReadonlyMap<string, string>;
  /** Nested messages of each panel (`apps/admin|seller/messages/en.json`); they may hold lists. */
  readonly panels: Readonly<Record<Panel, unknown>>;
  readonly release: number;
}

/** A text of the identity mail catalogue that a buyer may receive (not a seller's, an admin's or an agent's). */
export function isBuyerIdentityMailKey(key: string): boolean {
  if (!key.startsWith('identity.mail.')) return false;
  if (/\.(seller|admin|agent)(\.|$)/u.test(key)) return false;
  return /\.customer(\.|$)/u.test(key) || key.startsWith('identity.mail.common.');
}

/** Keys are 1 to 200 characters of letters, digits, dots, dashes and underscores. */
export const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/u;

export function buildManifest(sources: ManifestSources): Manifest {
  const entries: ManifestKey[] = [];
  const seen = new Set<string>();
  const add = (key: string, kind: TranslationKind, english: string): void => {
    if (!KEY_PATTERN.test(key)) throw new Error(`translation source: key ${key} is not allowed`);
    if (kind !== 'admin' && kind !== 'seller' && panelOfKey(key) !== null) {
      throw new Error(`translation source: key ${key} starts like a key of a panel`);
    }
    // `legal.` is the English of the published legal pages, which nobody translates (ADR-0068
    // decision 7): the store keeps those keys apart, so no text of the code may start like one.
    if (key.startsWith('legal.')) {
      throw new Error(`translation source: key ${key} starts like a key of a legal page`);
    }
    if (seen.has(key)) throw new Error(`translation source: key ${key} appears twice`);
    seen.add(key);
    entries.push({ key, kind, english, fingerprint: fingerprintOf(english) });
  };
  for (const [key, english] of flattenMessages(sources.site)) add(key, 'site', english);
  for (const [key, english] of Object.entries(sources.identityMail)) {
    if (isBuyerIdentityMailKey(key)) add(key, 'email', english);
  }
  for (const [key, english] of sources.notifications) add(key, 'email', english);
  for (const panel of PANELS) {
    for (const [key, english] of flattenPanelMessages(sources.panels[panel])) {
      add(`${PANEL_KEY_PREFIX[panel]}${key}`, panel, english);
    }
  }
  entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const hash = fingerprintOf(entries.map((e) => `${e.key}\u0000${e.fingerprint}`).join('\n'));
  return { release: sources.release, hash, keys: entries };
}

/**
 * The area a key belongs to, as the Translations list groups it: its first segment, and for a
 * panel's key the first segment after the panel's prefix.
 */
export function areaOf(catalogueKey: string): string {
  if (catalogueKey.startsWith('identity.mail.') || catalogueKey.startsWith('notifications.')) {
    return 'emails';
  }
  const panel = panelOfKey(catalogueKey);
  const key = panel === null ? catalogueKey : catalogueKey.slice(PANEL_KEY_PREFIX[panel].length);
  const dot = key.indexOf('.');
  return dot === -1 ? key : key.slice(0, dot);
}
