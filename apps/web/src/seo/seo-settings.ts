import { headers } from 'next/headers';
import { apiGet, apiGetWith, type ApiRead } from '../storefront/api.ts';
import {
  storefrontApiConfig,
  storefrontHostFor,
  type StorefrontApiConfig,
} from '../storefront/config.ts';
import { plainText } from './defaults.ts';

// The Market's SEO settings as the buyer site reads them (`GET storefront/seo`, SEO settings
// package S5; docs/modules/storefront/seo-settings.md). One read per Market, kept for a minute.
// Anything the read does not answer, or answers badly, leaves the code defaults in force: the
// message catalogue's store title and description, the code title template and no image. The
// reading is defensive on purpose: a wrong answer shows less, never markup or a link we did not
// mean. No server-only marker: the proxy reads it too (indexing header, analytics CSP), and it
// holds no secret.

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

/** The business facts of the OnlineStore node (SEO settings, Business details). */
export interface SiteOrganization {
  readonly legalName: string | null;
  readonly tradingName: string | null;
  readonly postalAddress: {
    readonly street: string;
    readonly city: string;
    readonly state: string;
    readonly postcode: string;
    /** ISO 3166-1 alpha-2. */
    readonly country: string;
  } | null;
  readonly contactEmail: string | null;
  /** E.164. */
  readonly contactPhone: string | null;
}

export interface SiteSeo {
  /**
   * The panel's indexing switch. Only one of three conditions: the env ceiling and real data are
   * the others (`indexing.ts`). False for anything but a confirmed `on`.
   */
  readonly indexing: boolean;
  /** Search Console and Bing Webmaster verification codes, for the home page head only. */
  readonly verification: { readonly google: string | null; readonly bing: string | null };
  /** The GA4 measurement id from the panel; null: the env's id, if any (`ga4-config.ts`). */
  readonly analyticsId: string | null;
  readonly organization: SiteOrganization;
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

const NO_ORGANIZATION: SiteOrganization = Object.freeze({
  legalName: null,
  tradingName: null,
  postalAddress: null,
  contactEmail: null,
  contactPhone: null,
});

export const DEFAULT_SITE_SEO: SiteSeo = Object.freeze({
  indexing: false,
  verification: Object.freeze({ google: null, bing: null }),
  analyticsId: null,
  organization: NO_ORGANIZATION,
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

/** The API's bounds (domain/seo-settings.ts): a wrong value is left out, never shown. */
const VERIFICATION = /^[A-Za-z0-9_-]{10,100}$/u;
const GA4 = /^G-[A-Z0-9]{6,12}$/u;
const E164 = /^\+[1-9][0-9]{7,14}$/u;
const EMAIL =
  /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/u;
const COUNTRY = /^[A-Z]{2}$/u;
const POSTCODE = /^[A-Za-z0-9 -]{3,10}$/u;

const matching = (value: unknown, pattern: RegExp): string | null =>
  typeof value === 'string' && pattern.test(value) ? value : null;

function addressOf(value: unknown): SiteOrganization['postalAddress'] {
  if (!isObject(value)) return null;
  const street = textOf(value.street, 100);
  const city = textOf(value.city, 60);
  const state = textOf(value.state, 30);
  const postcode = matching(value.postcode, POSTCODE);
  const country = matching(value.country, COUNTRY);
  if (street === undefined || city === undefined || state === undefined) return null;
  if (postcode === null || country === null) return null;
  return { street, city, state, postcode, country };
}

function organizationOf(value: unknown): SiteOrganization {
  if (!isObject(value)) return NO_ORGANIZATION;
  const email = matching(value.contactEmail, EMAIL);
  return {
    legalName: textOf(value.legalName, 150) ?? null,
    tradingName: textOf(value.tradingName, 100) ?? null,
    postalAddress: addressOf(value.postalAddress),
    contactEmail: email !== null && email.length <= 254 ? email : null,
    contactPhone: matching(value.contactPhone, E164),
  };
}

function verificationOf(value: unknown): SiteSeo['verification'] {
  if (!isObject(value)) return DEFAULT_SITE_SEO.verification;
  return {
    google: matching(value.google, VERIFICATION),
    bing: matching(value.bing, VERIFICATION),
  };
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
    // Only a confirmed `on` counts: any other value, or none, keeps the site out of the index.
    indexing: seo.indexing === 'on',
    verification: verificationOf(seo.verification),
    analyticsId: matching(seo.analyticsId, GA4),
    organization: organizationOf(seo.organization),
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
/**
 * How long the last good answer stands in for a failed refresh. A short API fault must not send
 * `noindex` to a crawler (a page can drop out of the index for it) or switch analytics on and off;
 * a longer one falls back to the defaults, indexing off. It never turns indexing on: only an
 * answer that said `on` within this window keeps it on.
 */
export const SEO_STALE_MS = 10 * 60_000;
/**
 * The time-out of a settings read, the same for the proxy and the pages: they share one cache
 * entry, so a shorter proxy read would decide for both.
 */
export const SEO_READ_TIMEOUT_MS = 1500;

interface Entry {
  readonly value: Promise<SiteSeo>;
  expires: number;
  /** The last good answer of this Market and when it was read. */
  readonly good?: { readonly value: SiteSeo; readonly at: number };
  /** Set once this entry's own read succeeded. */
  settled?: { readonly value: SiteSeo; readonly at: number };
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
 * it. A failed, off or too slow read answers the last good answer while it is under ten minutes
 * old, else the defaults, and is retried after ten seconds.
 */
export function readSiteSeo(
  marketId: string,
  read: SeoReader,
  now: number = Date.now(),
): Promise<SiteSeo> {
  const map = entries();
  const kept = map.get(marketId);
  if (kept !== undefined && kept.expires > now) return kept.value;
  // The age of an answer counts from the start of its read (at most the read time-out earlier).
  const good = kept?.settled ?? kept?.good;
  const fallback = (): SiteSeo => {
    entry.expires = now + SEO_FAILURE_TTL_MS;
    return good !== undefined && now - good.at < SEO_STALE_MS ? good.value : DEFAULT_SITE_SEO;
  };
  const entry: Entry = {
    expires: now + SEO_TTL_MS,
    ...(good === undefined ? {} : { good }),
    value: read().then(
      (answer) => {
        if (answer.kind !== 'ok') return fallback();
        const value = siteSeoOf(answer.body, marketId);
        entry.settled = { value, at: now };
        return value;
      },
      () => fallback(),
    ),
  };
  map.set(marketId, entry);
  return entry.value;
}

/** Empties the cache, for tests. */
export function clearSiteSeoCache(): void {
  entries().clear();
}

interface Incoming {
  get(name: string): string | null;
}

/**
 * The settings of the Market of a request's host, for callers with the request's headers in hand
 * (the proxy); the defaults on an unlisted host or no API.
 */
export function readSiteSeoWith(
  config: StorefrontApiConfig | null,
  incoming: Incoming,
  timeoutMs: number = SEO_READ_TIMEOUT_MS,
): Promise<SiteSeo> {
  if (config === null) return Promise.resolve(DEFAULT_SITE_SEO);
  const host = storefrontHostFor(config, incoming.get('host'));
  if (host === undefined) return Promise.resolve(DEFAULT_SITE_SEO);
  return readSiteSeo(host.marketId, () =>
    apiGetWith(config, incoming, 'storefront/seo', Date.now, { timeoutMs }),
  );
}

/** The settings of the Market of the request's host; the defaults on an unlisted host or no API. */
export async function loadSiteSeo(): Promise<SiteSeo> {
  const config = storefrontApiConfig();
  if (config === null) return DEFAULT_SITE_SEO;
  const host = storefrontHostFor(config, (await headers()).get('host'));
  if (host === undefined) return DEFAULT_SITE_SEO;
  return readSiteSeo(host.marketId, () =>
    apiGet('storefront/seo', { timeoutMs: SEO_READ_TIMEOUT_MS }),
  );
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
