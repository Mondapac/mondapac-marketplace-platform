// The form of the buyer site's footer (storefront `footer` use cases, footer management phase 1):
// the document as plain values, the read the screen gets, the checks the API makes (only to save a
// round trip: the API stays the judge) and the helpers that edit the document without changing
// the original.

export const FOOTER_READ_PERMISSION = 'storefront.footer.read';
export const FOOTER_EDIT_PERMISSION = 'storefront.footer.edit';
export const FOOTER_PUBLISH_PERMISSION = 'storefront.footer.publish';

export const FOOTER_PATH = '/content/footer';
export const FOOTER_API_PATH = 'storefront/admin/footer';
export const FOOTER_DRAFT_PATH = `${FOOTER_API_PATH}/draft`;
export const FOOTER_PUBLISH_PATH = `${FOOTER_API_PATH}/publish`;
export const FOOTER_RESTORE_PATH = `${FOOTER_API_PATH}/restore`;

export const TARGET_KINDS = ['site-page', 'info-page', 'category', 'path', 'external'] as const;
export type TargetKind = (typeof TARGET_KINDS)[number];

export type FooterTarget =
  | { readonly kind: 'site-page'; readonly key: string }
  | { readonly kind: 'info-page'; readonly key: string }
  | { readonly kind: 'category'; readonly id: string }
  | { readonly kind: 'path'; readonly path: string }
  | { readonly kind: 'external'; readonly url: string };

export interface FooterTrustItem {
  readonly id: string;
  readonly icon: string;
  readonly title: string;
  readonly shortTitle: string;
  readonly text: string;
  readonly shown: boolean;
}

export interface FooterLink {
  readonly id: string;
  readonly label: string;
  readonly target: FooterTarget;
  readonly shown: boolean;
}

export interface FooterColumn {
  readonly id: string;
  readonly title: string;
  readonly links: readonly FooterLink[];
}

export interface FooterDocument {
  readonly trustBar: { readonly shown: boolean; readonly items: readonly FooterTrustItem[] };
  readonly about: { readonly text: string };
  readonly contact: {
    readonly supportEmail: boolean;
    readonly deliveringTo: boolean;
    readonly socialLinks: boolean;
  };
  readonly columns: readonly FooterColumn[];
  readonly bottomBar: { readonly paymentMarks: readonly string[]; readonly backToTop: boolean };
}

export type LinkStatus = 'live' | 'page-not-live' | 'category-archived' | 'unknown';

export interface FooterLimits {
  readonly trustItems: number;
  readonly trustTitle: number;
  readonly trustShortTitle: number;
  readonly trustText: number;
  readonly about: number;
  readonly minColumns: number;
  readonly maxColumns: number;
  readonly columnTitle: number;
  readonly linksPerColumn: number;
  readonly linkLabel: number;
  readonly externalUrl: number;
}

export interface PageChoice {
  readonly key: string;
  readonly path: string;
  readonly live: boolean;
}

/** `GET storefront/admin/footer` and the answer of every change. */
export interface FooterAdminView {
  readonly version: number;
  readonly hasDraftChanges: boolean;
  readonly draft: {
    readonly document: FooterDocument;
    readonly changedAt: string | null;
    readonly changedBy: string | null;
  };
  readonly published: {
    readonly version: number;
    readonly document: FooterDocument;
    readonly publishedAt: string;
  } | null;
  readonly linkStatus: Readonly<Record<string, LinkStatus>>;
  readonly blockedFields: readonly string[];
  readonly versions: readonly {
    readonly version: number;
    readonly publishedAt: string;
    readonly publishedBy: string;
    readonly restoredFrom: number | null;
    readonly changed: readonly string[];
  }[];
  readonly defaults: FooterDocument;
  readonly choices: {
    readonly icons: readonly string[];
    readonly paymentMarks: readonly string[];
    readonly sitePages: readonly PageChoice[];
    readonly infoPages: readonly PageChoice[];
    readonly limits: FooterLimits;
  };
}

// ---- errors ---------------------------------------------------------------------------------

export type FooterCode = 'required' | 'too-long' | 'format' | 'markup' | 'duplicate' | 'invalid';
/** Errors by the API's field path (`columns[0].links[1].label`). */
export type FooterErrors = Readonly<Record<string, FooterCode>>;

const CODE_OF: Readonly<Record<string, FooterCode>> = {
  required: 'required',
  length: 'too-long',
  'too-long': 'too-long',
  format: 'format',
  markup: 'markup',
  duplicate: 'duplicate',
  duplicated: 'duplicate',
};

/** The API's refused fields as errors by path; a code this panel does not know reads as invalid. */
export function mapProblems(
  fields: readonly { readonly path: string; readonly code: string }[],
): FooterErrors {
  const out: Record<string, FooterCode> = {};
  for (const field of fields) out[field.path] = CODE_OF[field.code] ?? 'invalid';
  return out;
}

// ---- paths ----------------------------------------------------------------------------------

export const trustPath = (index: number, field: string): string =>
  `trustBar.items[${index}].${field}`;
export const columnPath = (index: number, field: string): string => `columns[${index}].${field}`;
export const linkPath = (column: number, index: number, field: string): string =>
  `columns[${column}].links[${index}].${field}`;
export const ABOUT_PATH = 'about.text';

// ---- checks ---------------------------------------------------------------------------------

const len = (value: string): number => [...value.trim()].length;
const MARKUP = /[<>]/u;
const CONTROL = /\p{C}/u;

function textCode(value: string, max: number): FooterCode | null {
  if (len(value) === 0) return 'required';
  if (len(value) > max) return 'too-long';
  if (MARKUP.test(value) || CONTROL.test(value)) return 'markup';
  return null;
}

function targetCode(target: FooterTarget, limits: FooterLimits): FooterCode | null {
  switch (target.kind) {
    case 'site-page':
    case 'info-page':
      return target.key === '' ? 'required' : null;
    case 'category':
      return target.id === '' ? 'required' : null;
    case 'path':
      if (target.path === '') return 'required';
      return target.path.startsWith('/') && !target.path.includes('//') && !MARKUP.test(target.path)
        ? null
        : 'format';
    case 'external':
      if (target.url === '') return 'required';
      if (target.url.length > limits.externalUrl) return 'too-long';
      return /^https:\/\/[^\s/@:]+(?:\/\S*)?$/u.test(target.url) && !MARKUP.test(target.url)
        ? null
        : 'format';
  }
}

/** The checks the API makes on a draft, by field path. */
export function validate(document: FooterDocument, limits: FooterLimits): FooterErrors {
  const out: Record<string, FooterCode> = {};
  const set = (path: string, code: FooterCode | null) => {
    if (code !== null) out[path] = code;
  };
  document.trustBar.items.forEach((item, index) => {
    set(trustPath(index, 'title'), textCode(item.title, limits.trustTitle));
    set(trustPath(index, 'shortTitle'), textCode(item.shortTitle, limits.trustShortTitle));
    set(trustPath(index, 'text'), textCode(item.text, limits.trustText));
  });
  set(ABOUT_PATH, textCode(document.about.text, limits.about));
  document.columns.forEach((column, c) => {
    set(columnPath(c, 'title'), textCode(column.title, limits.columnTitle));
    column.links.forEach((link, l) => {
      set(linkPath(c, l, 'label'), textCode(link.label, limits.linkLabel));
      set(linkPath(c, l, 'target'), targetCode(link.target, limits));
    });
  });
  return out;
}

// ---- editing --------------------------------------------------------------------------------

export function sameDocument(a: FooterDocument, b: FooterDocument): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function replaceAt<T>(list: readonly T[], index: number, next: T): T[] {
  return list.map((item, i) => (i === index ? next : item));
}

export function moved<T>(list: readonly T[], index: number, by: -1 | 1): T[] {
  const to = index + by;
  if (to < 0 || to >= list.length) return [...list];
  const out = [...list];
  const [item] = out.splice(index, 1);
  out.splice(to, 0, item as T);
  return out;
}

/** A short code (`link-2`) no id of the document uses; ids feed the translation keys. */
export function freshId(document: FooterDocument, prefix: 'link' | 'column' | 'trust'): string {
  const used = new Set<string>([
    ...document.trustBar.items.map((item) => item.id),
    ...document.columns.flatMap((column) => [column.id, ...column.links.map((link) => link.id)]),
  ]);
  let n = 1;
  while (used.has(`${prefix}-${n}`)) n += 1;
  return `${prefix}-${n}`;
}

export function blankTarget(kind: TargetKind): FooterTarget {
  switch (kind) {
    case 'site-page':
    case 'info-page':
      return { kind, key: '' };
    case 'category':
      return { kind, id: '' };
    case 'path':
      return { kind, path: '' };
    case 'external':
      return { kind, url: '' };
  }
}

export const targetValue = (target: FooterTarget): string => {
  switch (target.kind) {
    case 'site-page':
    case 'info-page':
      return target.key;
    case 'category':
      return target.id;
    case 'path':
      return target.path;
    case 'external':
      return target.url;
  }
};

export function withTargetValue(target: FooterTarget, value: string): FooterTarget {
  switch (target.kind) {
    case 'site-page':
    case 'info-page':
      return { kind: target.kind, key: value };
    case 'category':
      return { kind: 'category', id: value };
    case 'path':
      return { kind: 'path', path: value };
    case 'external':
      return { kind: 'external', url: value };
  }
}

/** The host of an external link as the browser reads it (punycode shows a look-alike domain). */
export function externalHost(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? parsed.hostname : null;
  } catch {
    return null;
  }
}

/** The request body of a draft save. */
export const draftRequest = (expectedVersion: number, document: FooterDocument) => ({
  expectedVersion,
  document,
});
