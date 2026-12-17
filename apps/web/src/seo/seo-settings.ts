import 'server-only';
import { headers } from 'next/headers';
import { apiGet, type ApiRead } from '../storefront/api.ts';
import { storefrontApiConfig, storefrontHostFor } from '../storefront/config.ts';
import { plainText } from './defaults.ts';

// The Market's SEO settings as the buyer site reads them (`GET storefront/seo`, SEO settings
// package S5; docs/modules/storefront/seo-settings.md). One read per Market, kept for a minute.
// Anything the read does not answer, or answers badly, leaves the code defaults in force: the
// message catalogue's store title and description, the code title template and no image. The
// reading is defensive on purpose: a wrong answer shows less, never markup or a link we did not
// mean.

/** The page types the admin can write a template for (the API's TEMPLATE_PAGE_TYPES). */
export const TEMPLATE_TYPES = [
  'home',
  'category',
  'product',
  'seller',
  'sellers',
  'landing',
] as const;
export type TemplateType = (typeof TEMPLATE_TYPES)[number];

export interface PageTypeTemplate {
  /** null: the code default of that page type. */
  readonly title: string | null;
  readonly description: string | null;
}

export interface SiteSeo {
  /** null: the store title of the message catalogue. */
  readonly siteName: string | null;
  /** `{title}` and optionally `{site}`; the code template when the answer has none. */
  readonly titleTemplate: string | null;
  /** null: the store description of the message catalogue. */
  readonly defaultDescription: string | null;
  /** The share image: its path on the image origin and its alt text. */
  readonly shareImage: { readonly path: string; readonly alt: string } | null;
  /** The uploaded site icon (its Market and version id); null: the leaf icon. */
  readonly siteIcon: { readonly marketId: string; readonly version: string } | null;
  readonly templates: Readonly<Record<TemplateType, PageTypeTemplate>>;
}

const NO_TEMPLATE: PageTypeTemplate = { title: null, description: null };

export const DEFAULT_SITE_SEO: SiteSeo = Object.freeze({
  siteName: null,
  titleTemplate: null,
  defaultDescription: null,
  shareImage: null,
  siteIcon: null,
  templates: Object.freeze({
    home: NO_TEMPLATE,
    category: NO_TEMPLATE,
    product: NO_TEMPLATE,
    seller: NO_TEMPLATE,
    sellers: NO_TEMPLATE,
    landing: NO_TEMPLATE,
  }),
});

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A text of the answer: plain, trimmed, non-empty and within `max`; else undefined. */
function textOf(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = plainText(value);
  return text === '' || Array.from(text).length > max ? undefined : text;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
/** The only path a share image may have: the API's public image route. */
const SHARE_IMAGE_PATH = /^\/storefront\/seo-images\/[A-Za-z0-9_-]{1,32}\/[0-9a-f-]{36}\/share$/u;

function shareImageOf(value: unknown): SiteSeo['shareImage'] {
  if (!isObject(value)) return null;
  const path = value.url;
  const alt = textOf(value.alt, 125);
  if (typeof path !== 'string' || !SHARE_IMAGE_PATH.test(path) || alt === undefined) return null;
  return { path, alt };
}

function templatesOf(value: unknown): SiteSeo['templates'] {
  const out = { ...DEFAULT_SITE_SEO.templates } as Record<TemplateType, PageTypeTemplate>;
  if (!isObject(value)) return out;
  for (const type of TEMPLATE_TYPES) {
    const entry = value[type];
    if (!isObject(entry)) continue;
    out[type] = {
      title: textOf(entry.title, 120) ?? null,
      description: textOf(entry.description, 160) ?? null,
    };
  }
  return out;
}

/** The settings of an API answer; the defaults for anything that is not well formed. */
export function siteSeoOf(body: unknown, marketId: string): SiteSeo {
  if (!isObject(body) || !isObject(body.seo)) return DEFAULT_SITE_SEO;
  const seo = body.seo;
  const template = textOf(seo.titleTemplate, 40);
  const icon = isObject(seo.siteIcon) ? seo.siteIcon : undefined;
  const version = icon?.version;
  return {
    siteName: textOf(seo.siteName, 60) ?? null,
    titleTemplate: template !== undefined && template.includes('{title}') ? template : null,
    defaultDescription: textOf(seo.defaultDescription, 160) ?? null,
    shareImage: shareImageOf(seo.shareImage),
    siteIcon:
      icon?.hasIcon === true && typeof version === 'string' && UUID.test(version)
        ? { marketId, version }
        : null,
    templates: templatesOf(seo.templates),
  };
}

/** How long a good answer is reused, and how long a failure keeps the defaults before a retry. */
export const SEO_TTL_MS = 60_000;
export const SEO_FAILURE_TTL_MS = 10_000;

interface Entry {
  readonly value: Promise<SiteSeo>;
  expires: number;
}

/** One map per process; a global under a registered symbol, like the page-read cache. */
const STORE = Symbol.for('mondapac.storefront.seo-settings');
type Holder = { [STORE]?: Map<string, Entry> };
function entries(): Map<string, Entry> {
  const holder = globalThis as Holder;
  holder[STORE] ??= new Map();
  return holder[STORE];
}

export type SeoReader = () => Promise<ApiRead<unknown>>;

/**
 * The Market's settings through the 60 s cache. Calls that arrive while one read is running share
 * it. A failed, off or too slow read answers the defaults and is retried after ten seconds.
 */
export function readSiteSeo(
  marketId: string,
  read: SeoReader,
  now: number = Date.now(),
): Promise<SiteSeo> {
  const map = entries();
  const kept = map.get(marketId);
  if (kept !== undefined && kept.expires > now) return kept.value;
  const entry: Entry = {
    expires: now + SEO_TTL_MS,
    value: read().then(
      (answer) => {
        if (answer.kind === 'ok') return siteSeoOf(answer.body, marketId);
        entry.expires = now + SEO_FAILURE_TTL_MS;
        return DEFAULT_SITE_SEO;
      },
      () => {
        entry.expires = now + SEO_FAILURE_TTL_MS;
        return DEFAULT_SITE_SEO;
      },
    ),
  };
  map.set(marketId, entry);
  return entry.value;
}

/** Empties the cache, for tests. */
export function clearSiteSeoCache(): void {
  entries().clear();
}

/** The settings of the Market of the request's host; the defaults on an unlisted host or no API. */
export async function loadSiteSeo(): Promise<SiteSeo> {
  const config = storefrontApiConfig();
  if (config === null) return DEFAULT_SITE_SEO;
  const host = storefrontHostFor(config, (await headers()).get('host'));
  if (host === undefined) return DEFAULT_SITE_SEO;
  return readSiteSeo(host.marketId, () => apiGet('storefront/seo', { timeoutMs: 1500 }));
}

const PLACEHOLDER = /\{([a-z]+)\}/gu;

/**
 * A page type's template filled with the page's values, or null when a placeholder has no value
 * (then the code default stays). One pass, so a value holding `{x}` is never read again.
 */
export function fillTemplate(
  template: string | null,
  values: Readonly<Record<string, string>>,
): string | null {
  if (template === null) return null;
  let missing = false;
  const text = template.replace(PLACEHOLDER, (_, key: string) => {
    const value = values[key]?.trim();
    if (value === undefined || value === '') {
      missing = true;
      return '';
    }
    return value;
  });
  return missing ? null : text;
}

/** The icon files a site icon version serves (the API's `site-icons` route). */
export const SITE_ICON_FILES = [
  'favicon.ico',
  'icon-48.png',
  'icon-96.png',
  'apple-180.png',
  'icon-192.png',
  'icon-512.png',
  'maskable-512.png',
] as const;
export type SiteIconFile = (typeof SITE_ICON_FILES)[number];

/** The path of one icon file of the Market's site icon; the path only, the origin is the caller's. */
export function siteIconPath(icon: NonNullable<SiteSeo['siteIcon']>, file: SiteIconFile): string {
  return `/storefront/site-icons/${encodeURIComponent(icon.marketId)}/${icon.version}/${file}`;
}
