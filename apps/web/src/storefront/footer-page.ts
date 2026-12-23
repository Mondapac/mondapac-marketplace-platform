// The footer the buyer site draws (`GET storefront/footer?language=fa`, footer management phase 3):
// the published CMS › Footer document with hidden items and not-live links already left out by the
// API, texts in the buyer's language where a Reviewed translation exists. This reads the answer
// again before it reaches a page, so a bad answer shows the built-in footer below, never a link or
// text we did not mean: texts are plain one-line text, an internal link starts with one `/`, an
// outside link is plain https with no user name, no port and no white space.

/** The trust bar icons the API allows (drawn by the footer). */
export const FOOTER_TRUST_ICONS = [
  'seal',
  'truck',
  'receipt',
  'lock',
  'support',
  'returns',
  'local',
  'leaf',
] as const;
export type FooterTrustIcon = (typeof FOOTER_TRUST_ICONS)[number];

/** The payment marks the bottom bar may show, in the order the footer draws them. */
export const FOOTER_PAYMENT_MARKS = [
  'visa',
  'mastercard',
  'amex',
  'apple-pay',
  'google-pay',
] as const;
export type FooterPaymentMark = (typeof FOOTER_PAYMENT_MARKS)[number];

export interface FooterTrustView {
  readonly id: string;
  readonly icon: FooterTrustIcon;
  readonly title: string;
  /** The phone's 2x2 trust bar shows this one. */
  readonly shortTitle: string;
  readonly text: string;
}

export interface FooterLinkView {
  readonly id: string;
  readonly label: string;
  readonly href: string;
  /** An outside site: opens in a new tab, no referrer, no opener. */
  readonly external: boolean;
}

export interface FooterColumnView {
  readonly id: string;
  readonly title: string;
  readonly links: readonly FooterLinkView[];
}

export interface FooterPage {
  readonly trustBar: { readonly shown: boolean; readonly items: readonly FooterTrustView[] };
  readonly about: { readonly text: string };
  readonly contact: {
    readonly supportEmail: boolean;
    readonly deliveringTo: boolean;
    readonly socialLinks: boolean;
  };
  readonly columns: readonly FooterColumnView[];
  readonly bottomBar: {
    readonly paymentMarks: readonly FooterPaymentMark[];
    readonly backToTop: boolean;
  };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// Translations may run to twice the English limits (40, 22, 100, 200 characters).
const MAX = { title: 80, short: 44, text: 200, about: 400, label: 80, href: 300 } as const;

/** A zero-width non-joiner or joiner between two letters or digits: a Persian or Arabic half-space. */
const JOINER_IN_WORD = /(?<=[\p{L}\p{N}]\p{M}*)[\u200C\u200D](?=[\p{L}\p{N}])/gu;

/** A plain one-line text: no markup, no control characters (a half-space inside a word is kept). */
function plainText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.length === 0 || text.length > max) return null;
  if (/[<>\p{Cc}\p{Cf}]/u.test(text.replace(JOINER_IN_WORD, ''))) return null;
  return text;
}

const CODE = /^[a-z0-9][a-z0-9-]{0,63}$/u;

/** Whether `href` is a site path (one leading `/`) or a plain https link with no port or user. */
export function footerHrefKind(href: string): 'internal' | 'external' | null {
  if (href.length === 0 || href.length > MAX.href || /[\s<>"'\\\p{Cc}]/u.test(href)) return null;
  if (href.startsWith('/')) return href.startsWith('//') ? null : 'internal';
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return null;
  if (url.port !== '' || url.hostname === '') return null;
  return 'external';
}

function trustOf(value: unknown): FooterTrustView | null {
  if (!isObject(value)) return null;
  const icon = FOOTER_TRUST_ICONS.find((candidate) => candidate === value.icon);
  const title = plainText(value.title, MAX.title);
  const shortTitle = plainText(value.shortTitle, MAX.short);
  const text = plainText(value.text, MAX.text);
  if (typeof value.id !== 'string' || !CODE.test(value.id)) return null;
  if (icon === undefined || title === null || shortTitle === null || text === null) return null;
  return { id: value.id, icon, title, shortTitle, text };
}

function linkOf(value: unknown): FooterLinkView | null {
  if (!isObject(value) || typeof value.id !== 'string' || !CODE.test(value.id)) return null;
  const label = plainText(value.label, MAX.label);
  if (label === null || typeof value.href !== 'string') return null;
  const kind = footerHrefKind(value.href);
  if (kind === null) return null;
  // The API says which links are outside; the address itself decides, so a mislabelled link never
  // opens an outside site in this tab, nor a site path in a new one.
  return { id: value.id, label, href: value.href, external: kind === 'external' };
}

function columnOf(value: unknown): FooterColumnView | null {
  if (!isObject(value) || typeof value.id !== 'string' || !CODE.test(value.id)) return null;
  const title = plainText(value.title, MAX.title);
  if (title === null || !Array.isArray(value.links)) return null;
  const links = (value.links as unknown[]).flatMap((entry) => {
    const link = linkOf(entry);
    return link === null ? [] : [link];
  });
  return links.length === 0 ? null : { id: value.id, title, links };
}

/** The footer of an API answer; null for an answer that is not well formed (the built-in one shows). */
export function footerPageOf(body: unknown): FooterPage | null {
  if (!isObject(body)) return null;
  const { trustBar, about, contact, bottomBar } = body;
  if (!isObject(trustBar) || !isObject(about) || !isObject(contact) || !isObject(bottomBar))
    return null;
  if (!Array.isArray(trustBar.items) || !Array.isArray(body.columns)) return null;
  if (
    typeof trustBar.shown !== 'boolean' ||
    typeof contact.supportEmail !== 'boolean' ||
    typeof contact.deliveringTo !== 'boolean' ||
    typeof contact.socialLinks !== 'boolean' ||
    typeof bottomBar.backToTop !== 'boolean' ||
    !Array.isArray(bottomBar.paymentMarks)
  ) {
    return null;
  }
  const aboutText = plainText(about.text, MAX.about);
  if (aboutText === null) return null;
  // A document whose every column is unusable is no footer: the built-in one shows instead.
  const items = (trustBar.items as unknown[]).flatMap((entry) => {
    const item = trustOf(entry);
    return item === null ? [] : [item];
  });
  const columns = (body.columns as unknown[]).flatMap((entry) => {
    const column = columnOf(entry);
    return column === null ? [] : [column];
  });
  if (columns.length === 0) return null;
  // Always in the one fixed order, each mark once.
  const marks = FOOTER_PAYMENT_MARKS.filter((mark) =>
    (bottomBar.paymentMarks as unknown[]).includes(mark),
  );
  return {
    trustBar: { shown: trustBar.shown && items.length > 0, items: items.slice(0, 4) },
    about: { text: aboutText },
    contact: {
      supportEmail: contact.supportEmail,
      deliveringTo: contact.deliveringTo,
      socialLinks: contact.socialLinks,
    },
    columns: columns.slice(0, 4),
    bottomBar: { paymentMarks: marks, backToTop: bottomBar.backToTop },
  };
}

const link = (id: string, label: string, href: string): FooterLinkView => ({
  id,
  label,
  href,
  external: false,
});

/**
 * The footer drawn when the API is off or its answer is unusable, so the footer is never empty. It
 * is the Market-neutral built-in footer of the API (no tax wording, no city, no payment provider)
 * with only pages the app serves today; the link list is checked against the real routes by
 * test/footer-page.spec.ts.
 */
export const BUILT_IN_FOOTER: FooterPage = {
  trustBar: {
    shown: true,
    items: [
      {
        id: 'certificates',
        icon: 'seal',
        title: 'Certificates checked',
        shortTitle: 'Certificates checked',
        text: "Our team reviews each seller's certificates before a label shows.",
      },
      {
        id: 'delivery',
        icon: 'truck',
        title: 'Local sellers, clear delivery',
        shortTitle: 'Clear delivery',
        text: 'Each seller shows its minimum order. Delivery is priced at checkout.',
      },
      {
        id: 'prices',
        icon: 'receipt',
        title: 'Clear prices',
        shortTitle: 'Clear prices',
        text: 'The price you see is the price you pay. Nothing is added at checkout but delivery.',
      },
      {
        id: 'secure',
        icon: 'lock',
        title: 'Secure checkout',
        shortTitle: 'Secure checkout',
        text: 'Payments are handled by our payment provider. We never store your card details.',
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
        link('offers', 'Offers', '/offers'),
        link('sellers', 'Sellers', '/sellers'),
        link('brands', 'Brands', '/brands'),
        link('saved-lists', 'Saved lists', '/account/lists'),
      ],
    },
    {
      id: 'help',
      title: 'Help',
      links: [
        link('help-centre', 'Help centre', '/help'),
        link('track-order', 'Track my order', '/account/orders'),
        link('help-delivery', 'Delivery and minimum orders', '/help/delivery'),
        link('help-returns', 'Returns and refunds', '/help/returns'),
        link('help-contact', 'Contact us', '/help/contact'),
      ],
    },
    {
      id: 'sell',
      title: 'Sell with us',
      links: [
        link('become-seller', 'Become a seller', '/sell'),
        link('seller-sign-in', 'Seller sign in', '/sell/sign-in'),
        link('seller-guidelines', 'Seller guidelines', '/sell/guidelines'),
        link('seller-terms', 'Seller terms', '/sell/terms'),
      ],
    },
    {
      id: 'about',
      title: 'About',
      links: [
        link('about-us', 'About us', '/about'),
        link('certificate-labels', 'Certificate labels', '/help/certificates'),
        link('review-policy', 'Review policy', '/review-policy'),
      ],
    },
  ],
  bottomBar: { paymentMarks: ['visa', 'mastercard', 'apple-pay', 'google-pay'], backToTop: true },
};
