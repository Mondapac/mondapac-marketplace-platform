import { pageLayoutOf, type LayoutSection } from './page-layout.ts';
import 'server-only';
import { DEFAULT_LOCALE } from '../i18n/locale.ts';
import { apiGet, MAIN_READ_TIMEOUT_MS, type ApiRead, type ReadOptions } from './api.ts';
import { isObject, safeHref, textOf } from './checks.ts';
import { languageQuery } from './language-query.ts';
import type { KeepRule } from './page-read-cache.ts';
import { PLACEHOLDER_KEYS } from './slides.ts';
import { storefrontApiConfig } from './config.ts';
import { tallPictureOf, widePictureOf, type ModulePicture } from './module-pictures.ts';

// The footer's information pages (help, delivery, returns, contact, certificate labels, about,
// terms, privacy, cookie policy, seller guidelines, seller terms; footer pages design v3, phase 0). Their text is
// written in the admin panel (Content › Pages, template `system.info`) and read here from
// `GET storefront/pages/<key>`. A page nobody published yet answers its template's empty defaults
// (versionNo null): the route then shows "coming soon". Every value is checked here before it
// becomes text: text stays text, a link is a site path or https only, an image is one of the
// buyer app's own ready-made pictures.

/** The system page key of each footer route, as the API names it. */
export const INFO_PAGES = {
  help: '/help',
  'help-delivery': '/help/delivery',
  'help-returns': '/help/returns',
  'help-contact': '/help/contact',
  'help-certificates': '/help/certificates',
  about: '/about',
  terms: '/terms',
  privacy: '/privacy',
  cookies: '/cookie-policy',
  'seller-guidelines': '/sell/guidelines',
  'seller-terms': '/sell/terms',
  // Not a footer "coming soon" page: until an admin publishes it, the route shows the approved
  // text kept in the message catalogue (app/review-policy/page.tsx).
  'review-policy': '/review-policy',
} as const;

export type InfoPageKey = keyof typeof INFO_PAGES;

/** Legal pages show their version number beside "Last updated". */
export const LEGAL_INFO_PAGES: ReadonlySet<InfoPageKey> = new Set([
  'terms',
  'privacy',
  'cookies',
  'seller-terms',
]);

export interface InfoSpan {
  readonly text: string;
  readonly href?: string;
}

export type InfoBlock =
  | { readonly type: 'heading'; readonly level: 2 | 3; readonly text: string }
  | { readonly type: 'paragraph'; readonly spans: readonly InfoSpan[] }
  | { readonly type: 'list'; readonly items: readonly (readonly InfoSpan[])[] };

export type InfoSection =
  | {
      readonly kind: 'text';
      readonly id: string;
      readonly blocks: readonly InfoBlock[];
      /** Centred text (page editor 2.4); absent: the natural start. */
      readonly align?: 'center';
      /** An optional button under the text. */
      readonly action?: { readonly href: string; readonly label: string };
    }
  | {
      readonly kind: 'image-text';
      readonly id: string;
      readonly heading?: string;
      readonly body: readonly InfoSpan[];
      readonly image?: ModulePicture;
      readonly imageSide: 'start' | 'end';
      /** How much of the width the picture takes; absent: half. */
      readonly imageShare?: 'third';
      readonly action?: { readonly href: string; readonly label: string };
    };

export interface InfoFaq {
  readonly title?: string;
  readonly items: readonly { readonly question: string; readonly answer: readonly InfoSpan[] }[];
}

export interface InfoPageContent {
  readonly versionNo: number;
  /** When the shown version was published (ISO instant); null if the API did not say. */
  readonly publishedAt: string | null;
  /** The page's own search description, when the admin wrote one. */
  readonly description?: string;
  readonly sections: readonly InfoSection[];
  readonly faq: InfoFaq | null;
  /** The placement id of the questions module; set with `layout`. */
  readonly faqId?: string;
  /** The page's sections and columns (page editor 2.2); absent: sections in order, then questions. */
  readonly layout?: readonly LayoutSection[];
}

export type InfoRead =
  | { readonly kind: 'page'; readonly page: InfoPageContent }
  /** Never published, no API (sample site) or no such page: "coming soon". */
  | { readonly kind: 'none' }
  /** The read failed (refused, too slow, unreachable): "this page didn't load". */
  | { readonly kind: 'failed' };

const MAX_SPANS = 20;
const MAX_BLOCKS = 40;
const MAX_LIST_ITEMS = 30;
const MAX_FAQ_ITEMS = 20;
const MAX_SECTIONS = 10;

const arrayOf = (value: unknown, max: number): readonly unknown[] =>
  Array.isArray(value) ? value.slice(0, max) : [];

/** A paragraph's spans: text, each optionally a safe link. Empty when nothing is usable. */
export function spansOf(value: unknown): InfoSpan[] {
  return arrayOf(value, MAX_SPANS).flatMap((entry) => {
    if (!isObject(entry)) return [];
    const text = textOf(entry.text, 1000);
    if (text === undefined) return [];
    const href = safeHref(entry.href);
    return [href === undefined ? { text } : { text, href }];
  });
}

export function blocksOf(value: unknown): InfoBlock[] {
  return arrayOf(value, MAX_BLOCKS).flatMap((entry): InfoBlock[] => {
    if (!isObject(entry)) return [];
    if (entry.type === 'heading') {
      const text = textOf(entry.text, 160);
      if (text === undefined) return [];
      return [{ type: 'heading', level: entry.level === 3 ? 3 : 2, text }];
    }
    if (entry.type === 'paragraph') {
      const spans = spansOf(entry.spans);
      return spans.length === 0 ? [] : [{ type: 'paragraph', spans }];
    }
    if (entry.type === 'list') {
      const items = arrayOf(entry.items, MAX_LIST_ITEMS)
        .map(spansOf)
        .filter((item) => item.length > 0);
      return items.length === 0 ? [] : [{ type: 'list', items }];
    }
    return [];
  });
}

/** A text block with its alignment and button (page editor 2.4); null when nothing is usable. */
export function textSectionOf(
  id: string,
  config: Readonly<Record<string, unknown>>,
): InfoSection | null {
  const blocks = blocksOf(config.blocks);
  if (blocks.length === 0) return null;
  const href = safeHref(config.href);
  const label = textOf(config.ctaLabel, 40);
  return {
    kind: 'text',
    id,
    blocks,
    ...(config.align === 'center' ? { align: 'center' as const } : {}),
    ...(href !== undefined && label !== undefined ? { action: { href, label } } : {}),
  };
}

export function imageTextOf(
  id: string,
  config: Readonly<Record<string, unknown>>,
  media: string | null = storefrontApiConfig()?.imageOrigin ?? null,
): InfoSection | null {
  const heading = textOf(config.heading, 120);
  const body = spansOf(config.body);
  if (heading === undefined && body.length === 0) return null;
  const image = tallPictureOf(config.image, media);
  const href = safeHref(config.href);
  const label = textOf(config.ctaLabel, 40);
  return {
    kind: 'image-text',
    id,
    ...(heading === undefined ? {} : { heading }),
    body,
    ...(image === undefined ? {} : { image }),
    imageSide: config.imageSide === 'end' ? 'end' : 'start',
    ...(config.imageShare === 'third' ? { imageShare: 'third' as const } : {}),
    ...(href !== undefined && label !== undefined ? { action: { href, label } } : {}),
  };
}

export function faqOf(config: Readonly<Record<string, unknown>>): InfoFaq | null {
  const items = arrayOf(config.items, MAX_FAQ_ITEMS).flatMap((entry) => {
    if (!isObject(entry)) return [];
    const question = textOf(entry.question, 200);
    const answer = spansOf(entry.answer);
    return question === undefined || answer.length === 0 ? [] : [{ question, answer }];
  });
  if (items.length === 0) return null;
  const title = textOf(config.title, 80);
  return title === undefined ? { items } : { title, items };
}

/** The icons of an info strip, as the API's module catalogue names them. */
export const STRIP_ICONS = ['delivery', 'tax', 'certified', 'support', 'returns', 'local'] as const;
export type StripIcon = (typeof STRIP_ICONS)[number];

export interface StripItem {
  readonly icon: StripIcon;
  /** The admin's own words; absent: the site's translated wording for the icon. */
  readonly text?: string;
  readonly href?: string;
}

/** The items of an info strip: a known icon, optional text and an optional safe link. */
export function stripOf(config: Readonly<Record<string, unknown>>): StripItem[] {
  return arrayOf(config.items, 4).flatMap((entry): StripItem[] => {
    if (!isObject(entry)) return [];
    const icon = STRIP_ICONS.find((known) => known === entry.icon);
    if (icon === undefined) return [];
    const text = textOf(entry.text, 80);
    const href = safeHref(entry.href);
    return [
      { icon, ...(text === undefined ? {} : { text }), ...(href === undefined ? {} : { href }) },
    ];
  });
}

export interface BrandHeader {
  readonly name: string;
  readonly description?: string;
  readonly logo?: { readonly src: string; readonly alt: string };
  /** A wide picture behind the header (page editor 2.4). */
  readonly backdrop?: ModulePicture;
}

/** A brand header: the brand's name, a short text and a ready-made picture (never an outside URL). */
export function brandHeaderOf(
  config: Readonly<Record<string, unknown>>,
  media: string | null = storefrontApiConfig()?.imageOrigin ?? null,
): BrandHeader | null {
  const name = textOf(config.name, 80);
  if (name === undefined) return null;
  const description = textOf(config.description, 300);
  const logo = isObject(config.logo) ? config.logo : undefined;
  const ref = logo?.ref;
  const alt = textOf(logo?.alt, 160);
  const backdrop = widePictureOf(config.backdrop, media);
  return {
    name,
    ...(description === undefined ? {} : { description }),
    ...(backdrop === undefined
      ? {}
      : {
          backdrop: {
            src: backdrop.src,
            alt: backdrop.alt,
            ...(backdrop.set === undefined ? {} : { set: backdrop.set }),
          },
        }),
    ...(typeof ref === 'string' && PLACEHOLDER_KEYS.has(ref) && alt !== undefined
      ? { logo: { src: `/placeholders/${ref}.jpg`, alt } }
      : {}),
  };
}

const ID = /^[A-Za-z0-9_-]{1,64}$/u;

/**
 * The content of a published information page, or null when the answer is not one: not a page,
 * never published (versionNo null) or nothing usable in it.
 */
export function infoPageOf(body: unknown): InfoPageContent | null {
  if (!isObject(body) || body.kind !== 'page' || !isObject(body.page)) return null;
  const page = body.page;
  const versionNo = page.versionNo;
  if (typeof versionNo !== 'number' || !Number.isInteger(versionNo) || versionNo < 1) return null;
  const sections: InfoSection[] = [];
  let faq: InfoFaq | null = null;
  let faqId: string | null = null;
  for (const slot of arrayOf(page.slots, 4)) {
    if (!isObject(slot)) continue;
    for (const placed of arrayOf(slot.modules, MAX_SECTIONS + 1)) {
      if (!isObject(placed) || !isObject(placed.config)) continue;
      const id = typeof placed.id === 'string' && ID.test(placed.id) ? placed.id : null;
      if (id === null) continue;
      if (slot.key === 'body' && placed.module === 'text-block') {
        const section = textSectionOf(id, placed.config);
        if (section !== null) sections.push(section);
      } else if (slot.key === 'body' && placed.module === 'image-text') {
        const section = imageTextOf(id, placed.config);
        if (section !== null) sections.push(section);
      } else if (slot.key === 'faq' && placed.module === 'faq' && faq === null) {
        faq = faqOf(placed.config);
        if (faq !== null) faqId = id;
      }
    }
  }
  if (sections.length === 0 && faq === null) return null;
  const publishedAt =
    typeof page.publishedAt === 'string' && !Number.isNaN(Date.parse(page.publishedAt))
      ? page.publishedAt
      : null;
  const description = isObject(page.seo) ? textOf(page.seo.description, 300) : undefined;
  const layout = pageLayoutOf(body);
  return {
    versionNo,
    publishedAt,
    ...(description === undefined ? {} : { description }),
    sections: sections.slice(0, MAX_SECTIONS),
    faq,
    ...(layout === null ? {} : { layout }),
    ...(layout === null || faqId === null ? {} : { faqId }),
  };
}

/** Kept by the short page-read cache: a page, or the storefront's own "no such page". */
export const keepInfoAnswer: KeepRule = (answer) =>
  answer.kind === 'ok' ||
  (answer.kind === 'failed' &&
    answer.status === 404 &&
    answer.code === 'storefront.page-not-found');

export type InfoReader = (path: string, options?: ReadOptions) => Promise<ApiRead<unknown>>;

/**
 * The published information page behind a footer route. The metadata and the page read the same
 * answer through the short page-read cache, so one request costs one API read.
 */
export async function loadInfoPage(
  key: InfoPageKey,
  language: string = DEFAULT_LOCALE,
  read: InfoReader = apiGet,
): Promise<InfoRead> {
  // Another language asks for the page's Reviewed translations; the API answers the English text
  // by text where a translation is missing, and for a language the Market has not published.
  const answer = await read(
    `storefront/pages/${encodeURIComponent(key)}${languageQuery(language)}`,
    {
      share: keepInfoAnswer,
      timeoutMs: MAIN_READ_TIMEOUT_MS,
    },
  );
  if (answer.kind === 'off') return { kind: 'none' };
  if (answer.kind === 'failed') {
    return answer.code === 'storefront.page-not-found' ? { kind: 'none' } : { kind: 'failed' };
  }
  const page = infoPageOf(answer.body);
  return page === null ? { kind: 'none' } : { kind: 'page', page };
}
