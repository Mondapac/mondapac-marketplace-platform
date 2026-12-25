/**
 * The tokens of the Mondapac customer email standard v1.0 (2026-12-05; palette B Bazaar Warm),
 * copied from `docs/design/tokens/email/email-tokens.json`. A spec keeps the two equal, so a
 * change to the standard's tokens is made in the JSON file and here together.
 */
export const EMAIL_COLOR = {
  navy: '#00255C',
  orange: '#FE7002',
  orangeText: '#B04A00',
  page: '#FBF7F2',
  surface: '#FFFFFF',
  subtle: '#FBF7F2',
  border: '#ECE4DA',
  borderStrong: '#D9CFC5',
  text: '#2A2420',
  text2: '#4A403A',
  muted: '#6B5F57',
  navyTint: '#E9EDF4',
  orangeTint: '#FFEFE2',
  success: '#226030',
  successTint: '#E8F4EA',
  warning: '#6E5300',
  warningTint: '#FFF7D6',
  error: '#9E2B20',
  errorTint: '#FCEBE9',
} as const;

/**
 * The six families of the standard (section 3). Every mail belongs to exactly one; the pill shows
 * which kind of news it is. Seller and admin mails use `account` (never `marketing`).
 */
export const MAIL_FAMILIES = [
  'account',
  'security',
  'order',
  'refund',
  'cancelled',
  'marketing',
] as const;
export type MailFamily = (typeof MAIL_FAMILIES)[number];

export const EMAIL_FAMILY: Readonly<
  Record<MailFamily, { readonly label: string; readonly pillBg: string; readonly pillText: string }>
> = {
  account: { label: 'Your account', pillBg: '#E9EDF4', pillText: '#00255C' },
  security: { label: 'Security', pillBg: '#FFF7D6', pillText: '#6E5300' },
  order: { label: 'Your order', pillBg: '#FFEFE2', pillText: '#B04A00' },
  refund: { label: 'Refund', pillBg: '#E8F4EA', pillText: '#226030' },
  cancelled: { label: 'Cancelled', pillBg: '#FCEBE9', pillText: '#9E2B20' },
  marketing: { label: 'Your cart', pillBg: '#FFEFE2', pillText: '#B04A00' },
};

/**
 * The pill of a marketing mail names its topic (standard section 3: "YOUR CART (or topic)"). A
 * closed list: the label is never free text from a caller.
 */
export const MARKETING_TOPIC_LABEL = {
  cart: 'Your cart',
  order: 'Your order',
  offers: 'Offers',
  news: 'News',
} as const;
export type MarketingTopic = keyof typeof MARKETING_TOPIC_LABEL;

export const EMAIL_NOTICE = {
  info: { bg: '#E9EDF4', bar: '#00255C' },
  security: { bg: '#FFF7D6', bar: '#6E5300' },
  success: { bg: '#E8F4EA', bar: '#226030' },
  error: { bg: '#FCEBE9', bar: '#9E2B20' },
} as const;

export const EMAIL_FONT = "Manrope, 'Segoe UI', Helvetica, Arial, sans-serif";
export const EMAIL_CODE_FONT = "Consolas, 'Courier New', monospace";

/** The hosted logo files (standard section 9: PNG @2x with width, height and alt). */
export const EMAIL_LOGO = {
  header: { file: 'logo-horizontal-fullcolour@2x.png', width: 160, height: 28 },
  footer: { file: 'logo-horizontal-reverse@2x.png', width: 120, height: 21 },
  alt: 'Mondapac',
} as const;
