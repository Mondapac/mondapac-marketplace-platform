import {
  at,
  closedObject,
  code,
  href,
  isRecord,
  list,
  oneOf,
  problem,
  sitePath,
  text,
  uuid,
  type Problems,
} from './fields';
import { icuLiteral, plainOf } from './page-texts';
import { INFO_TEMPLATE_KEY, SYSTEM_PAGE_LIST } from './templates';

// The footer of the buyer site as one document (footer management design v3, phase 1; john's
// decisions 18-19 Dec 2026). Five areas, each with one data source: the trust bar, the about text,
// which contact lines show (their data stays on its own settings page: support email, social
// links), two to four link columns and the bottom bar (payment marks, back to top). The legal
// links (Terms, Privacy, Cookie settings) and the company line (year, legal name, ABN) are not in
// the document: the buyer app always draws them. Texts are plain one-line text, never markup;
// every address is built by code from a closed target, or is a checked site path or https link.
// Pure.

/** The icons a trust bar item may use (drawn by the buyer app). */
export const FOOTER_ICONS = [
  'seal',
  'truck',
  'receipt',
  'lock',
  'support',
  'returns',
  'local',
  'leaf',
] as const;
export type FooterIcon = (typeof FOOTER_ICONS)[number];

/** The payment marks the bottom bar may show (a choice of several: checkboxes in the admin). */
export const PAYMENT_MARKS = ['visa', 'mastercard', 'amex', 'apple-pay', 'google-pay'] as const;
export type PaymentMark = (typeof PAYMENT_MARKS)[number];

/** The kinds of place a footer link may go to. */
export const FOOTER_TARGET_KINDS = [
  'site-page',
  'info-page',
  'category',
  'path',
  'external',
] as const;

export const FOOTER_LIMITS = {
  trustItems: 4,
  trustTitle: 40,
  trustShortTitle: 22,
  trustText: 100,
  about: 200,
  minColumns: 2,
  maxColumns: 4,
  columnTitle: 40,
  linksPerColumn: 8,
  linkLabel: 40,
  externalUrl: 300,
} as const;

/**
 * A page of the buyer app a footer link may name, and whether the app serves it now (`live`
 * false: the app shows its "coming soon" page, so the link is hidden on the site; john's Q3). Code,
 * not data: when the app ships one of these pages, its entry here turns live in the same change.
 */
export interface FooterSitePage {
  readonly key: string;
  readonly path: string;
  readonly live: boolean;
}

export const FOOTER_SITE_PAGES: readonly FooterSitePage[] = [
  { key: 'home', path: '/', live: true },
  { key: 'offers', path: '/offers', live: true },
  { key: 'sellers', path: '/sellers', live: true },
  { key: 'brands', path: '/brands', live: true },
  { key: 'saved-lists', path: '/account/lists', live: true },
  { key: 'track-order', path: '/account/orders', live: true },
  { key: 'become-seller', path: '/sell', live: true },
  { key: 'seller-sign-in', path: '/sell/sign-in', live: true },
  { key: 'cookie-settings', path: '/cookies', live: true },
  { key: 'browse', path: '/browse', live: false },
  { key: 'express', path: '/express', live: false },
  { key: 'certified', path: '/certified', live: false },
  { key: 'best-sellers', path: '/best-sellers', live: false },
  { key: 'new', path: '/new', live: false },
  { key: 'gift-cards', path: '/gift-cards', live: false },
  { key: 'recipes', path: '/recipes', live: false },
  { key: 'delivery-area', path: '/delivery-area', live: false },
];

const SITE_PAGES = new Map(FOOTER_SITE_PAGES.map((page) => [page.key, page]));

/** The information pages (Content › Pages, template `system.info`): live once published. */
export const FOOTER_INFO_PAGES: readonly { readonly key: string; readonly path: string }[] =
  SYSTEM_PAGE_LIST.filter((page) => page.templateKey === INFO_TEMPLATE_KEY).map((page) => ({
    key: page.key,
    path: page.path,
  }));

const INFO_PAGES = new Map(FOOTER_INFO_PAGES.map((page) => [page.key, page]));

export type FooterTarget =
  | { readonly kind: 'site-page'; readonly key: string }
  | { readonly kind: 'info-page'; readonly key: string }
  | { readonly kind: 'category'; readonly id: string }
  | { readonly kind: 'path'; readonly path: string }
  | { readonly kind: 'external'; readonly url: string };

export interface FooterTrustItem {
  readonly id: string;
  readonly icon: FooterIcon;
  readonly title: string;
  /** The phone's 2x2 trust bar shows this one. */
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
  /** Which contact lines show; their data lives on its own page (Support contact, Social media). */
  readonly contact: {
    readonly supportEmail: boolean;
    readonly deliveringTo: boolean;
    readonly socialLinks: boolean;
  };
  readonly columns: readonly FooterColumn[];
  readonly bottomBar: {
    readonly paymentMarks: readonly PaymentMark[];
    readonly backToTop: boolean;
  };
}

/** The sections of the document, for the audit and the version history ("what changed"). */
export const FOOTER_SECTIONS = ['trust-bar', 'about', 'contact', 'columns', 'bottom-bar'] as const;
export type FooterSection = (typeof FOOTER_SECTIONS)[number];

const link = (id: string, label: string, target: FooterTarget): FooterLink => ({
  id,
  label,
  target,
  shown: true,
});
const site = (key: string): FooterTarget => ({ kind: 'site-page', key });
const info = (key: string): FooterTarget => ({ kind: 'info-page', key });

/**
 * The built-in footer, Market-neutral: what a Market with no default of its own starts from
 * (before an admin saves one, and on "Reset to default"). A Market's own default (its tax wording,
 * its city, its payment provider) is Market data in `config/storefront-footer-defaults/<MARKET>.json`
 * (ADR-0003 decision 2); the launch Market's holds the texts of design section 5.
 */
export const DEFAULT_FOOTER: FooterDocument = {
  trustBar: {
    shown: true,
    items: [
      {
        id: 'certificates',
        icon: 'seal',
        title: 'Certificates checked',
        shortTitle: 'Certificates checked',
        text: "Our team reviews each seller's certificates before a label shows.",
        shown: true,
      },
      {
        id: 'delivery',
        icon: 'truck',
        title: 'Local sellers, clear delivery',
        shortTitle: 'Clear delivery',
        text: 'Each seller shows its minimum order. Delivery is priced at checkout.',
        shown: true,
      },
      {
        id: 'prices',
        icon: 'receipt',
        title: 'Clear prices',
        shortTitle: 'Clear prices',
        text: 'The price you see is the price you pay. Nothing is added at checkout but delivery.',
        shown: true,
      },
      {
        id: 'secure',
        icon: 'lock',
        title: 'Secure checkout',
        shortTitle: 'Secure checkout',
        text: 'Payments are handled by our payment provider. We never store your card details.',
        shown: true,
      },
    ],
  },
  about: {
    text:
      'Local food sellers in one place: butchers, bakers, pantry makers and more. ' +
      'Every product shows who made it and where it comes from.',
  },
  contact: { supportEmail: true, deliveringTo: true, socialLinks: true },
  columns: [
    {
      id: 'shop',
      title: 'Shop',
      links: [
        link('offers', 'Offers', site('offers')),
        link('sellers', 'Sellers', site('sellers')),
        link('brands', 'Brands', site('brands')),
        link('saved-lists', 'Saved lists', site('saved-lists')),
        link('browse', 'Browse products', site('browse')),
        link('express', 'Express, same day', site('express')),
      ],
    },
    {
      id: 'help',
      title: 'Help',
      links: [
        link('help-centre', 'Help centre', info('help')),
        link('track-order', 'Track my order', site('track-order')),
        link('help-delivery', 'Delivery and minimum orders', info('help-delivery')),
        link('help-returns', 'Returns and refunds', info('help-returns')),
        link('help-contact', 'Contact us', info('help-contact')),
      ],
    },
    {
      id: 'sell',
      title: 'Sell with us',
      links: [
        link('become-seller', 'Become a seller', site('become-seller')),
        link('seller-sign-in', 'Seller sign in', site('seller-sign-in')),
        link('seller-guidelines', 'Seller guidelines', info('seller-guidelines')),
        link('seller-terms', 'Seller terms', info('seller-terms')),
      ],
    },
    {
      id: 'about',
      title: 'About',
      links: [
        link('about-us', 'About Mondapac', info('about')),
        link('certificate-labels', 'Certificate labels', info('help-certificates')),
        link('review-policy', 'Review policy', info('review-policy')),
      ],
    },
  ],
  bottomBar: { paymentMarks: ['visa', 'mastercard', 'apple-pay', 'google-pay'], backToTop: true },
};

// ---- parsing --------------------------------------------------------------------------------

/** Markup characters: a footer text is shown as plain text, so it never holds a tag. */
const MARKUP = /[<>]/u;

function plain(problems: Problems, path: string, value: unknown, max: number): string | null {
  const checked = text(problems, path, value, max);
  if (checked !== null && MARKUP.test(checked)) {
    problem(problems, path, 'markup');
    return null;
  }
  return checked;
}

function flag(problems: Problems, path: string, value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  problem(problems, path, value === undefined ? 'required' : 'type');
  return null;
}

/** An outside link: `https`, a host, no user name or password, no port. */
function external(problems: Problems, path: string, value: unknown): string | null {
  if (typeof value === 'string' && value.length > FOOTER_LIMITS.externalUrl) {
    problem(problems, path, 'length');
    return null;
  }
  if (typeof value === 'string' && !value.startsWith('https://')) {
    problem(problems, path, 'format');
    return null;
  }
  const checked = href(problems, path, value);
  if (checked === null) return null;
  const url = new URL(checked);
  // Kept only as sent: a URL the parser rewrites (case, encoding, dots, a lone host) is refused,
  // so what the admin reviewed is what buyers open, and the stored form is never longer.
  if (url.port !== '' || checked !== value || MARKUP.test(checked)) {
    problem(problems, path, 'format');
    return null;
  }
  return checked;
}

function target(problems: Problems, path: string, value: unknown): FooterTarget | null {
  if (!closedObject(problems, path, value, ['kind', 'key', 'id', 'path', 'url'])) return null;
  const kind = oneOf(problems, at(path, 'kind'), value.kind, FOOTER_TARGET_KINDS);
  const only = (keep: string) =>
    ['key', 'id', 'path', 'url']
      .filter((key) => key !== keep && value[key] !== undefined)
      .forEach((key) => problem(problems, at(path, key), 'unknown-field'));
  switch (kind) {
    case 'site-page':
    case 'info-page': {
      only('key');
      const key = code(problems, at(path, 'key'), value.key);
      if (key === null) return null;
      if (!(kind === 'site-page' ? SITE_PAGES : INFO_PAGES).has(key)) {
        problem(problems, at(path, 'key'), 'enum');
        return null;
      }
      return { kind, key };
    }
    case 'category': {
      only('id');
      const id = uuid(problems, at(path, 'id'), value.id);
      return id === null ? null : { kind, id };
    }
    case 'path': {
      only('path');
      const raw = value.path;
      // `//` anywhere is refused: never a protocol-relative address, never an empty segment.
      if (typeof raw !== 'string' || !sitePath(raw) || raw.includes('//')) {
        problem(problems, at(path, 'path'), raw === undefined ? 'required' : 'format');
        return null;
      }
      return { kind, path: raw };
    }
    case 'external': {
      only('url');
      const url = external(problems, at(path, 'url'), value.url);
      return url === null ? null : { kind, url };
    }
    default:
      return null;
  }
}

function unique(problems: Problems, path: string, seen: Set<string>, id: string | null): void {
  if (id === null) return;
  if (seen.has(id)) problem(problems, path, 'duplicate');
  seen.add(id);
}

/**
 * Checks a whole footer document. Every problem is pushed with its path (`columns[1].links[0].
 * target.url`); null when there is any. Ids are short codes the admin page keeps for each item:
 * trust items, columns and links are each unique (links across the whole document), since the
 * translation keys are built from them.
 */
export function parseFooter(problems: Problems, path: string, raw: unknown): FooterDocument | null {
  const before = problems.length;
  if (!closedObject(problems, path, raw, ['trustBar', 'about', 'contact', 'columns', 'bottomBar']))
    return null;

  let trustBar: FooterDocument['trustBar'] | null = null;
  const trustPath = at(path, 'trustBar');
  if (closedObject(problems, trustPath, raw.trustBar, ['shown', 'items'])) {
    const shown = flag(problems, at(trustPath, 'shown'), raw.trustBar.shown);
    const ids = new Set<string>();
    const items = list(
      problems,
      at(trustPath, 'items'),
      raw.trustBar.items,
      0,
      FOOTER_LIMITS.trustItems,
      (itemPath, entry): FooterTrustItem | null => {
        if (
          !closedObject(problems, itemPath, entry, [
            'id',
            'icon',
            'title',
            'shortTitle',
            'text',
            'shown',
          ])
        )
          return null;
        const id = code(problems, at(itemPath, 'id'), entry.id);
        unique(problems, at(itemPath, 'id'), ids, id);
        const icon = oneOf(problems, at(itemPath, 'icon'), entry.icon, FOOTER_ICONS);
        const title = plain(problems, at(itemPath, 'title'), entry.title, FOOTER_LIMITS.trustTitle);
        const shortTitle = plain(
          problems,
          at(itemPath, 'shortTitle'),
          entry.shortTitle,
          FOOTER_LIMITS.trustShortTitle,
        );
        const body = plain(problems, at(itemPath, 'text'), entry.text, FOOTER_LIMITS.trustText);
        const itemShown = flag(problems, at(itemPath, 'shown'), entry.shown);
        return id === null ||
          icon === null ||
          title === null ||
          shortTitle === null ||
          body === null ||
          itemShown === null
          ? null
          : { id, icon, title, shortTitle, text: body, shown: itemShown };
      },
    );
    if (shown !== null && items !== null) trustBar = { shown, items };
  }

  let about: FooterDocument['about'] | null = null;
  const aboutPath = at(path, 'about');
  if (closedObject(problems, aboutPath, raw.about, ['text'])) {
    const body = plain(problems, at(aboutPath, 'text'), raw.about.text, FOOTER_LIMITS.about);
    if (body !== null) about = { text: body };
  }

  let contact: FooterDocument['contact'] | null = null;
  const contactPath = at(path, 'contact');
  if (
    closedObject(problems, contactPath, raw.contact, [
      'supportEmail',
      'deliveringTo',
      'socialLinks',
    ])
  ) {
    const supportEmail = flag(problems, at(contactPath, 'supportEmail'), raw.contact.supportEmail);
    const deliveringTo = flag(problems, at(contactPath, 'deliveringTo'), raw.contact.deliveringTo);
    const socialLinks = flag(problems, at(contactPath, 'socialLinks'), raw.contact.socialLinks);
    if (supportEmail !== null && deliveringTo !== null && socialLinks !== null) {
      contact = { supportEmail, deliveringTo, socialLinks };
    }
  }

  const columnIds = new Set<string>();
  const linkIds = new Set<string>();
  const columns = list(
    problems,
    at(path, 'columns'),
    raw.columns,
    FOOTER_LIMITS.minColumns,
    FOOTER_LIMITS.maxColumns,
    (columnPath, entry): FooterColumn | null => {
      if (!closedObject(problems, columnPath, entry, ['id', 'title', 'links'])) return null;
      const id = code(problems, at(columnPath, 'id'), entry.id);
      unique(problems, at(columnPath, 'id'), columnIds, id);
      const title = plain(
        problems,
        at(columnPath, 'title'),
        entry.title,
        FOOTER_LIMITS.columnTitle,
      );
      const links = list(
        problems,
        at(columnPath, 'links'),
        entry.links,
        1,
        FOOTER_LIMITS.linksPerColumn,
        (linkPath, linkEntry): FooterLink | null => {
          if (!closedObject(problems, linkPath, linkEntry, ['id', 'label', 'target', 'shown']))
            return null;
          const linkId = code(problems, at(linkPath, 'id'), linkEntry.id);
          unique(problems, at(linkPath, 'id'), linkIds, linkId);
          const label = plain(
            problems,
            at(linkPath, 'label'),
            linkEntry.label,
            FOOTER_LIMITS.linkLabel,
          );
          const to = target(problems, at(linkPath, 'target'), linkEntry.target);
          const shown = flag(problems, at(linkPath, 'shown'), linkEntry.shown);
          return linkId === null || label === null || to === null || shown === null
            ? null
            : { id: linkId, label, target: to, shown };
        },
      );
      return id === null || title === null || links === null ? null : { id, title, links };
    },
  );

  let bottomBar: FooterDocument['bottomBar'] | null = null;
  const bottomPath = at(path, 'bottomBar');
  if (closedObject(problems, bottomPath, raw.bottomBar, ['paymentMarks', 'backToTop'])) {
    const marksPath = at(bottomPath, 'paymentMarks');
    const marks = raw.bottomBar.paymentMarks;
    let paymentMarks: PaymentMark[] | null = null;
    if (!Array.isArray(marks)) {
      problem(problems, marksPath, marks === undefined ? 'required' : 'type');
    } else if (
      marks.length > PAYMENT_MARKS.length ||
      marks.some((mark) => !(PAYMENT_MARKS as readonly unknown[]).includes(mark)) ||
      new Set(marks).size !== marks.length
    ) {
      problem(problems, marksPath, 'enum');
    } else {
      // Kept in the catalogue's order, so the same choice always reads the same.
      paymentMarks = PAYMENT_MARKS.filter((mark) => (marks as unknown[]).includes(mark));
    }
    const backToTop = flag(problems, at(bottomPath, 'backToTop'), raw.bottomBar.backToTop);
    if (paymentMarks !== null && backToTop !== null) bottomBar = { paymentMarks, backToTop };
  }

  if (
    problems.length > before ||
    trustBar === null ||
    about === null ||
    contact === null ||
    columns === null ||
    bottomBar === null
  ) {
    return null;
  }
  return { trustBar, about, contact, columns, bottomBar };
}

/** A stored document read back: checked again, or null (a damaged row is never served). */
export function readStoredFooter(raw: unknown): FooterDocument | null {
  if (!isRecord(raw)) return null;
  const problems: Problems = [];
  return parseFooter(problems, '', raw);
}

// ---- comparing ------------------------------------------------------------------------------

const SECTION_OF: Readonly<Record<FooterSection, keyof FooterDocument>> = {
  'trust-bar': 'trustBar',
  about: 'about',
  contact: 'contact',
  columns: 'columns',
  'bottom-bar': 'bottomBar',
};

/** The sections that differ between two documents, in document order. */
export function changedFooterSections(
  before: FooterDocument,
  after: FooterDocument,
): FooterSection[] {
  return FOOTER_SECTIONS.filter(
    (section) =>
      JSON.stringify(before[SECTION_OF[section]]) !== JSON.stringify(after[SECTION_OF[section]]),
  );
}

// ---- where links go -------------------------------------------------------------------------

/** What a link's target is now: `live`, or hidden on the site (with why, for the admin chip). */
export type FooterLinkStatus = 'live' | 'page-not-live' | 'category-archived' | 'unknown';

export interface FooterLinkFacts {
  /** The information pages that have a published version. */
  readonly publishedInfoPages: ReadonlySet<string>;
  /** Live category id -> its site path; null when catalog could not answer. */
  readonly categoryPaths: ReadonlyMap<string, string> | null;
}

/** A site path's own page, when it names one of the known pages; else it is taken as live. */
function pathStatus(path: string, facts: FooterLinkFacts): FooterLinkStatus {
  const bare = path.split('?')[0]!;
  const page = FOOTER_SITE_PAGES.find((entry) => entry.path === bare);
  if (page !== undefined) return page.live ? 'live' : 'page-not-live';
  const infoPage = FOOTER_INFO_PAGES.find((entry) => entry.path === bare);
  if (infoPage !== undefined) {
    return facts.publishedInfoPages.has(infoPage.key) ? 'live' : 'page-not-live';
  }
  return 'live';
}

export function footerLinkStatus(target: FooterTarget, facts: FooterLinkFacts): FooterLinkStatus {
  switch (target.kind) {
    case 'site-page':
      return SITE_PAGES.get(target.key)?.live === true ? 'live' : 'page-not-live';
    case 'info-page':
      return facts.publishedInfoPages.has(target.key) ? 'live' : 'page-not-live';
    case 'category':
      if (facts.categoryPaths === null) return 'unknown';
      return facts.categoryPaths.has(target.id) ? 'live' : 'category-archived';
    case 'path':
      return pathStatus(target.path, facts);
    case 'external':
      return 'live';
  }
}

/** The address a live link opens, built by code; null when it is not live. */
export function footerHref(target: FooterTarget, facts: FooterLinkFacts): string | null {
  if (footerLinkStatus(target, facts) !== 'live') return null;
  switch (target.kind) {
    case 'site-page':
      return SITE_PAGES.get(target.key)!.path;
    case 'info-page':
      return INFO_PAGES.get(target.key)!.path;
    case 'category':
      return facts.categoryPaths?.get(target.id) ?? null;
    case 'path':
      return target.path;
    case 'external':
      return target.url;
  }
}

// ---- translation ----------------------------------------------------------------------------

/** The translation key prefix of the footer texts (languages' `page` keys). */
export const FOOTER_TEXT_PREFIX = 'page.footer.';

export interface FooterText {
  readonly key: string;
  readonly english: string;
}

const keys = {
  trustTitle: (id: string) => `${FOOTER_TEXT_PREFIX}trust.${id}.title`,
  trustShort: (id: string) => `${FOOTER_TEXT_PREFIX}trust.${id}.short`,
  trustText: (id: string) => `${FOOTER_TEXT_PREFIX}trust.${id}.text`,
  about: () => `${FOOTER_TEXT_PREFIX}about`,
  column: (id: string) => `${FOOTER_TEXT_PREFIX}columns.${id}.title`,
  link: (id: string) => `${FOOTER_TEXT_PREFIX}links.${id}.label`,
};

/**
 * The texts buyers can see in a published footer, as translatable texts (ICU literals). A hidden
 * trust item or link, or the trust bar switched off, gives no text: nothing to translate.
 */
export function footerTextsOf(document: FooterDocument): FooterText[] {
  const out: FooterText[] = [];
  const add = (key: string, english: string) => out.push({ key, english: icuLiteral(english) });
  if (document.trustBar.shown) {
    for (const item of document.trustBar.items.filter((entry) => entry.shown)) {
      add(keys.trustTitle(item.id), item.title);
      add(keys.trustShort(item.id), item.shortTitle);
      add(keys.trustText(item.id), item.text);
    }
  }
  add(keys.about(), document.about.text);
  for (const column of document.columns) {
    add(keys.column(column.id), column.title);
    for (const entry of column.links.filter((item) => item.shown)) {
      add(keys.link(entry.id), entry.label);
    }
  }
  return out;
}

// ---- the buyer's footer ---------------------------------------------------------------------

export interface PublicFooter {
  readonly trustBar: {
    readonly shown: boolean;
    readonly items: readonly {
      readonly id: string;
      readonly icon: FooterIcon;
      readonly title: string;
      readonly shortTitle: string;
      readonly text: string;
    }[];
  };
  readonly about: { readonly text: string };
  readonly contact: FooterDocument['contact'];
  readonly columns: readonly {
    readonly id: string;
    readonly title: string;
    readonly links: readonly {
      readonly id: string;
      readonly label: string;
      readonly href: string;
      /** An outside site: the app opens it in a new tab with `rel="noopener noreferrer"`. */
      readonly external: boolean;
    }[];
  }[];
  readonly bottomBar: FooterDocument['bottomBar'];
}

/**
 * What the buyer site draws: hidden items and links left out, links whose page is not live left
 * out (john's Q3), a column with no link left left out, and each text in the buyer's language
 * when a Reviewed translation exists (`translated`, by key; the English otherwise).
 */
/** How much longer than the English a translated text may be. */
const TRANSLATION_ROOM = 2;

export function publicFooterOf(
  document: FooterDocument,
  facts: FooterLinkFacts,
  translated: Readonly<Record<string, string>> | null,
): PublicFooter {
  // A translation meets the checks of the English it replaces (no hidden characters, no markup,
  // NFC), with room for longer languages (twice the field's limit); otherwise the English shows.
  const say = (key: string, english: string, max: number): string => {
    const message = translated?.[key];
    if (message === undefined) return english;
    const plainText = plainOf(message);
    if (plainText === null) return english;
    const problems: Problems = [];
    const checked = text(problems, key, plainText, max * TRANSLATION_ROOM);
    return checked === null || problems.length > 0 || MARKUP.test(checked) ? english : checked;
  };
  const items = document.trustBar.shown
    ? document.trustBar.items
        .filter((item) => item.shown)
        .map((item) => ({
          id: item.id,
          icon: item.icon,
          title: say(keys.trustTitle(item.id), item.title, FOOTER_LIMITS.trustTitle),
          shortTitle: say(keys.trustShort(item.id), item.shortTitle, FOOTER_LIMITS.trustShortTitle),
          text: say(keys.trustText(item.id), item.text, FOOTER_LIMITS.trustText),
        }))
    : [];
  const columns = document.columns
    .map((column) => ({
      id: column.id,
      title: say(keys.column(column.id), column.title, FOOTER_LIMITS.columnTitle),
      links: column.links.flatMap((entry) => {
        if (!entry.shown) return [];
        const address = footerHref(entry.target, facts);
        if (address === null) return [];
        return [
          {
            id: entry.id,
            label: say(keys.link(entry.id), entry.label, FOOTER_LIMITS.linkLabel),
            href: address,
            external: entry.target.kind === 'external',
          },
        ];
      }),
    }))
    .filter((column) => column.links.length > 0);
  return {
    trustBar: { shown: document.trustBar.shown && items.length > 0, items },
    about: { text: say(keys.about(), document.about.text, FOOTER_LIMITS.about) },
    contact: document.contact,
    columns,
    bottomBar: document.bottomBar,
  };
}

/** Every text of a document by its path, for the blocked words warning (paths only leave). */
export function footerTextsByPath(document: FooterDocument): Record<string, string> {
  const out: Record<string, string> = {};
  document.trustBar.items.forEach((item, index) => {
    const path = `trustBar.items[${index}]`;
    out[`${path}.title`] = item.title;
    out[`${path}.shortTitle`] = item.shortTitle;
    out[`${path}.text`] = item.text;
  });
  out['about.text'] = document.about.text;
  document.columns.forEach((column, index) => {
    out[`columns[${index}].title`] = column.title;
    column.links.forEach((entry, linkIndex) => {
      out[`columns[${index}].links[${linkIndex}].label`] = entry.label;
    });
  });
  return out;
}
