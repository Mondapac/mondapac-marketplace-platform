// Answers and keys of the storefront SEO routes (apps/api storefront module; SEO tab phase 1,
// john 17 Dec 2026). The panel follows what the API answers; it checks a few things first only so
// that an obvious mistake never leaves the page. The API checks everything again.

export const SEO_VIEW_PERMISSION = 'storefront.seo.view';
export const SEO_EDIT_PERMISSION = 'storefront.seo.edit';
/** Protected: the indexing switch, business details and tool codes (phase 3; step-up on save). */
export const SEO_MANAGE_PERMISSION = 'storefront.seo.manage';

export const SEO_PATH = 'storefront/admin/seo';
export const SEO_HISTORY_PATH = `${SEO_PATH}/history`;
export const SEO_RESTORE_PATH = `${SEO_PATH}/restore`;
export const SEO_PROTECTED_PATH = `${SEO_PATH}/protected`;
export const SEO_SHARE_IMAGE_PATH = 'storefront/admin/seo-images/share';
export const SEO_ICON_PATH = 'storefront/admin/seo-images/site-icon';

export const PAGE_TYPES = ['home', 'category', 'product', 'seller', 'sellers', 'landing'] as const;
export type PageType = (typeof PAGE_TYPES)[number];

/** The placeholders each page type's templates may use (the API refuses any other). */
export const PLACEHOLDERS: Readonly<Record<PageType, readonly string[]>> = {
  home: ['site'],
  category: ['category', 'parent', 'count'],
  product: ['product', 'seller', 'category', 'summary'],
  seller: ['seller', 'city', 'count'],
  sellers: ['count'],
  landing: ['title'],
};

export const BOUNDS = {
  siteName: 60,
  titleTemplate: 40,
  descriptionMin: 50,
  descriptionMax: 160,
  alt: 125,
  templateTitle: 120,
  templateDescription: 160,
  tradingName: 100,
  legalName: 150,
  street: 100,
  city: 60,
  state: 30,
  contactEmail: 254,
} as const;

// The API's patterns (apps/api storefront domain/seo-settings.ts), checked here only so an obvious
// mistake never leaves the page.
export const POSTCODE = /^[A-Za-z0-9 -]{3,10}$/u;
export const COUNTRY = /^[A-Z]{2}$/u;
export const E164 = /^\+[1-9][0-9]{7,14}$/u;
export const EMAIL =
  /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/u;
export const VERIFICATION = /^[A-Za-z0-9_-]{10,100}$/u;
export const GA4 = /^G-[A-Z0-9]{6,12}$/u;

export interface PostalAddress {
  readonly street: string;
  readonly city: string;
  readonly state: string;
  readonly postcode: string;
  readonly country: string;
}

/**
 * The protected fields (`storefront.seo.manage`), sent together to `PUT .../protected`: the route
 * needs every one of them. `logo` and `abn` are not edited in this tab (the logo comes from the
 * site icon, the ABN from Social media: decision Q1); they are sent back as they are.
 */
export interface ManageSettings {
  readonly indexing: 'on' | 'off';
  readonly logo: { readonly ref: string; readonly alt: string } | null;
  readonly tradingName: string | null;
  readonly legalName: string | null;
  readonly abn: string | null;
  readonly postalAddress: PostalAddress | null;
  readonly contactEmail: string | null;
  readonly contactPhone: string | null;
  readonly googleVerification: string | null;
  readonly bingVerification: string | null;
  readonly analyticsId: string | null;
}

export const SELLER_PAGES = ['with-products', 'none'] as const;
export type SellerPages = (typeof SELLER_PAGES)[number];

export interface PageTemplate {
  readonly title: string | null;
  readonly description: string | null;
}

export interface SeoSettings {
  readonly indexing: 'on' | 'off';
  readonly siteName: string;
  readonly titleTemplate: string;
  readonly defaultDescription: string;
  readonly defaultShareImage: { readonly ref: string; readonly alt: string } | null;
  readonly sellerPages: SellerPages;
  readonly sameAs: readonly string[];
  readonly pageTemplates: Readonly<Record<PageType, PageTemplate>>;
  readonly manage: ManageSettings;
}

export interface LastChanged {
  readonly at: string;
  readonly byDisplayName: string | null;
  readonly byKind: 'member' | 'platform' | 'system';
}

export interface SeoAnswer {
  readonly version: number;
  readonly settings: SeoSettings;
  readonly sampleDataLock: boolean;
  readonly envCeiling: 'on' | 'off';
  readonly lastChanged: LastChanged | null;
}

export interface SeoPageData {
  readonly seo: SeoAnswer;
  /** The id of the icon in use (also its version), or null for the leaf icon. */
  readonly iconId: string | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** The protected fields before anything is saved (version 0). */
export const EMPTY_MANAGE: ManageSettings = {
  indexing: 'off',
  logo: null,
  tradingName: null,
  legalName: null,
  abn: null,
  postalAddress: null,
  contactEmail: null,
  contactPhone: null,
  googleVerification: null,
  bingVerification: null,
  analyticsId: null,
};

const textOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);

function addressOf(value: unknown): PostalAddress | null {
  if (!isRecord(value)) return null;
  const { street, city, state, postcode, country } = value;
  if (
    typeof street !== 'string' ||
    typeof city !== 'string' ||
    typeof state !== 'string' ||
    typeof postcode !== 'string' ||
    typeof country !== 'string'
  ) {
    return null;
  }
  return { street, city, state, postcode, country };
}

function manageOf(s: Record<string, unknown>): ManageSettings {
  return {
    indexing: s.indexing === 'on' ? 'on' : 'off',
    logo:
      isRecord(s.logo) && typeof s.logo.ref === 'string' && typeof s.logo.alt === 'string'
        ? { ref: s.logo.ref, alt: s.logo.alt }
        : null,
    tradingName: textOrNull(s.tradingName),
    legalName: textOrNull(s.legalName),
    abn: textOrNull(s.abn),
    postalAddress: addressOf(s.postalAddress),
    contactEmail: textOrNull(s.contactEmail),
    contactPhone: textOrNull(s.contactPhone),
    googleVerification: textOrNull(s.googleVerification),
    bingVerification: textOrNull(s.bingVerification),
    analyticsId: textOrNull(s.analyticsId),
  };
}

function templateOf(value: unknown): PageTemplate {
  const row = isRecord(value) ? value : {};
  return {
    title: typeof row.title === 'string' ? row.title : null,
    description: typeof row.description === 'string' ? row.description : null,
  };
}

/** The SEO read as the API answers it, or null when the answer is not that shape. */
export function seoAnswerOf(body: unknown): SeoAnswer | null {
  if (!isRecord(body) || typeof body.version !== 'number' || !isRecord(body.settings)) return null;
  const s = body.settings;
  if (
    typeof s.siteName !== 'string' ||
    typeof s.titleTemplate !== 'string' ||
    typeof s.defaultDescription !== 'string' ||
    (s.sellerPages !== 'with-products' && s.sellerPages !== 'none') ||
    !Array.isArray(s.sameAs) ||
    !isRecord(s.pageTemplates)
  ) {
    return null;
  }
  const image = isRecord(s.defaultShareImage) ? s.defaultShareImage : null;
  const last = isRecord(body.lastChanged) ? body.lastChanged : null;
  const templates = s.pageTemplates;
  return {
    version: body.version,
    settings: {
      indexing: s.indexing === 'on' ? 'on' : 'off',
      siteName: s.siteName,
      titleTemplate: s.titleTemplate,
      defaultDescription: s.defaultDescription,
      defaultShareImage:
        image !== null && typeof image.ref === 'string' && typeof image.alt === 'string'
          ? { ref: image.ref, alt: image.alt }
          : null,
      sellerPages: s.sellerPages,
      sameAs: s.sameAs.filter((u): u is string => typeof u === 'string'),
      pageTemplates: Object.fromEntries(
        PAGE_TYPES.map((type) => [type, templateOf(templates[type])]),
      ) as Record<PageType, PageTemplate>,
      manage: manageOf(s),
    },
    sampleDataLock: body.sampleDataLock === true,
    envCeiling: body.envCeiling === 'on' ? 'on' : 'off',
    lastChanged:
      last !== null &&
      typeof last.at === 'string' &&
      (last.byKind === 'member' || last.byKind === 'platform' || last.byKind === 'system')
        ? {
            at: last.at,
            byDisplayName: typeof last.byDisplayName === 'string' ? last.byDisplayName : null,
            byKind: last.byKind,
          }
        : null,
  };
}

/** The icon in use from `GET site-icon`: the version is the id of the chosen icon image. */
export function iconIdOf(body: unknown): string | null | undefined {
  if (!isRecord(body)) return undefined;
  if (body.version === null) return null;
  return typeof body.version === 'string' ? body.version : undefined;
}

/** What the file pickers offer and what the API accepts. */
export const SHARE_ACCEPT = 'image/png,image/webp,image/jpeg';
export const ICON_ACCEPT = 'image/png,image/webp';
export const SHARE_TYPES: readonly string[] = ['image/png', 'image/webp', 'image/jpeg'];
export const ICON_TYPES: readonly string[] = ['image/png', 'image/webp'];
export const MAX_SHARE_BYTES = 5 * 1024 * 1024;
export const MAX_ICON_BYTES = 2 * 1024 * 1024;

/** The admin-only route that serves one uploaded or saved picture, for the preview. */
export const previewUrl = (imageId: string, size: 'share' | 'icon-96' | 'icon-192'): string =>
  `/api/storefront/admin/seo-images/${imageId}/${size}`;

/** Text length as the API counts it: code points of the NFC-normalised, trimmed text. */
export const textLength = (text: string): number => Array.from(text.normalize('NFC').trim()).length;

// Controls, invisible format characters (U+200C stays), line and paragraph separators and markup.
const FORBIDDEN_TEXT = /(?!\u200c)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>]/u;
export const hasForbiddenText = (text: string): boolean =>
  FORBIDDEN_TEXT.test(text.normalize('NFC').trim());

/** True when a template uses a word the page type lacks, or has an unbalanced or empty brace. */
export function badPlaceholder(template: string, allowed: readonly string[]): boolean {
  const stripped = template.replace(/\{([^{}]*)\}/gu, (_, name: string) =>
    allowed.includes(name) ? '' : '\u0000',
  );
  return stripped.includes('\u0000') || /[{}]/u.test(stripped);
}

/** Fills a template with sample words; unknown words stay as they are. */
export function fillTemplate(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{([^{}]*)\}/gu, (whole, name: string) => values[name] ?? whole);
}
