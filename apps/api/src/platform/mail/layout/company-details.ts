import type { MarketContext } from '@mondapac/shared-kernel';

/**
 * The company's details for a mail's footer line (footer management phase 4, owner decision Q4):
 * Settings › General › Business details is their one source. The settings module implements the
 * port; `platform/mail` imports no module (bound by `MailModule.register`).
 */
export interface MailCompanyDetails {
  /** The registered name; the line is built only when one is set. */
  readonly legalName: string;
  /** The business number as stored (digits), or null. */
  readonly businessNumber: string | null;
  /** The postal address, only when all five parts are set. */
  readonly address: {
    readonly street: string;
    readonly city: string;
    readonly state: string;
    readonly postcode: string;
    /** ISO 3166-1 alpha-2. */
    readonly country: string;
  } | null;
}

/** Reads the Market's Business details; null while no legal name is set. Throws when unreadable. */
export interface MailCompanyDetailsSource {
  read(market: MarketContext): Promise<MailCompanyDetails | null>;
}

export const MAIL_COMPANY_DETAILS = Symbol('MAIL_COMPANY_DETAILS');

/** How the Market writes its business number in a mail (`mailLayout.businessNumber`). */
export interface MailBusinessNumberFormat {
  /** The number's name, such as "ABN". */
  readonly label: string;
  /** Digit groups, such as [2, 3, 3, 3]; a number of another length is shown ungrouped. */
  readonly groups: readonly number[];
}

const REGION_NAMES = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'code' });

/**
 * Whether the Market's Business details name the sender of a marketing mail in full (marketing
 * plan PR 5.3): legal name, business number and postal address. The configured free-text line
 * never counts, and neither does a store that cannot be read.
 */
export interface MailSenderIdentity {
  isIdentified(market: MarketContext): Promise<boolean>;
}

export const MAIL_SENDER_IDENTITY = Symbol('MAIL_SENDER_IDENTITY');

/** Whether the company line built from these details holds the name, the number and the address. */
export function namesTheSender(
  details: MailCompanyDetails | null,
  format: MailBusinessNumberFormat | null,
): details is MailCompanyDetails {
  return (
    details !== null &&
    format !== null &&
    details.legalName.trim() !== '' &&
    details.businessNumber !== null &&
    details.address !== null
  );
}

/**
 * Remembers each Market's details for `ttlMs` (Mohammad, PR 1936): a bulk send reads the store
 * once a minute, not once a mail; a change in Business details reaches mails within that time.
 * A failed read is not remembered.
 */
export function rememberedFor(
  source: MailCompanyDetailsSource,
  ttlMs: number,
  now: () => number,
): MailCompanyDetailsSource {
  const kept = new Map<
    string,
    { readonly at: number; readonly value: MailCompanyDetails | null }
  >();
  return {
    async read(market) {
      const hit = kept.get(market.marketId);
      if (hit !== undefined && now() - hit.at < ttlMs) return hit.value;
      const value = await source.read(market);
      kept.set(market.marketId, { at: now(), value });
      return value;
    },
  };
}

function grouped(digits: string, groups: readonly number[]): string {
  if (groups.reduce((sum, size) => sum + size, 0) !== digits.length) return digits;
  const parts: string[] = [];
  let at = 0;
  for (const size of groups) {
    parts.push(digits.slice(at, at + size));
    at += size;
  }
  return parts.join(' ');
}

/**
 * The footer's company line: "legal name · ABN 12 345 678 901 · street, city state postcode",
 * the country's English name added when it is not the Market's own. The number is left out when
 * the Market names no format, the address when a part is missing. Plain text: the HTML part
 * escapes it (render-mail).
 */
export function companyLineOf(
  details: MailCompanyDetails,
  format: MailBusinessNumberFormat | null,
  marketCountry: string | null,
): string {
  const parts = [details.legalName];
  if (details.businessNumber !== null && format !== null) {
    parts.push(`${format.label} ${grouped(details.businessNumber, format.groups)}`);
  }
  const address = details.address;
  if (address !== null) {
    let line = `${address.street}, ${address.city} ${address.state} ${address.postcode}`;
    if (address.country !== marketCountry) {
      const name = REGION_NAMES.of(address.country);
      line += `, ${name ?? address.country}`;
    }
    parts.push(line);
  }
  return parts.join(' · ');
}
