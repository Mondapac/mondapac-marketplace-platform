import {
  FOOTER_NETWORKS,
  type BusinessAddress,
  type FooterDetails,
  type FooterNetwork,
} from './types.ts';

// The footer's social links and Business details (`GET settings/public/footer`, settings module,
// footer pages phase 4 and footer management phase 4). The API only answers networks that are
// switched on with a link; this reads the answer again before it reaches a page, so a bad answer
// shows less, never a link we did not mean: each link must be https on its own network's host,
// the ABN eleven digits, and each business text plain (no control, format or markup character)
// within the API's length.

export const NO_FOOTER_DETAILS: FooterDetails = {
  social: [],
  abn: null,
  legalName: null,
  tradingName: null,
  address: null,
};

// The API's rule for a business text (settings `isPlainBusinessText`); a text that breaks it is
// dropped, never shown.
const UNSAFE_TEXT =
  /(?!\u200C)[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\u034F\u115F\u1160\u2800\u3164\uFFA0<>]/u;
const STACKED_MARKS = /\p{M}{3,}/u;
const LATIN = /\p{Script=Latin}/u;
const CYRILLIC_OR_GREEK = /[\p{Script=Cyrillic}\p{Script=Greek}]/u;

/** A business text as the API keeps it: plain, NFC, trimmed, 1 to `max` characters; else null. */
function businessText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const count = Array.from(value).length;
  if (
    count < 1 ||
    count > max ||
    value.trim() !== value ||
    value.normalize('NFC') !== value ||
    value.toLowerCase() === 'none' ||
    value.includes('  ') ||
    UNSAFE_TEXT.test(value) ||
    STACKED_MARKS.test(value) ||
    value.split(/\s+/u).some((word) => LATIN.test(word) && CYRILLIC_OR_GREEK.test(word))
  )
    return null;
  return value;
}

/** The address with all five parts well formed; null otherwise (never a part-address). */
function addressOf(value: unknown): BusinessAddress | null {
  if (!isObject(value)) return null;
  const street = businessText(value.street, 100);
  const city = businessText(value.city, 60);
  const state = businessText(value.state, 30);
  const postcode =
    typeof value.postcode === 'string' &&
    /^(?=.{3,12}$)[A-Za-z0-9](?:[A-Za-z0-9 -]*[A-Za-z0-9])?$/u.test(value.postcode)
      ? value.postcode
      : null;
  const country =
    typeof value.country === 'string' && /^[A-Z]{2}$/u.test(value.country) ? value.country : null;
  if (street === null || city === null || state === null || postcode === null || country === null)
    return null;
  return { street, city, state, postcode, country };
}

/** The hosts each network's links may use (the host itself or a sub-domain). */
const HOSTS: Readonly<Record<FooterNetwork, readonly string[]>> = {
  instagram: ['instagram.com'],
  facebook: ['facebook.com', 'fb.com'],
  tiktok: ['tiktok.com'],
  youtube: ['youtube.com', 'youtu.be'],
  x: ['x.com', 'twitter.com'],
  linkedin: ['linkedin.com'],
  pinterest: ['pinterest.com', 'pinterest.com.au'],
  whatsapp: ['wa.me', 'whatsapp.com'],
  telegram: ['t.me', 'telegram.me'],
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** Whether `url` is a plain https link on one of the network's hosts. */
export function isNetworkLink(network: FooterNetwork, url: string): boolean {
  if (url.length > 300 || /[\s<>"'\\]/u.test(url)) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '')
    return false;
  if (parsed.port !== '') return false;
  return HOSTS[network].some(
    (host) => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`),
  );
}

/** The footer details of an API answer; nothing for an answer that is not well formed. */
export function footerDetailsOf(body: unknown): FooterDetails {
  if (!isObject(body)) return NO_FOOTER_DETAILS;
  const seen = new Set<string>();
  const social: { network: FooterNetwork; url: string }[] = [];
  if (Array.isArray(body.social)) {
    for (const entry of body.social as unknown[]) {
      if (!isObject(entry) || typeof entry.network !== 'string' || typeof entry.url !== 'string') {
        continue;
      }
      const network = FOOTER_NETWORKS.find((candidate) => candidate === entry.network);
      if (network === undefined || seen.has(network) || !isNetworkLink(network, entry.url))
        continue;
      seen.add(network);
      social.push({ network, url: entry.url });
    }
  }
  // The footer lists them in the one fixed order, whatever order the answer came in.
  social.sort((a, b) => FOOTER_NETWORKS.indexOf(a.network) - FOOTER_NETWORKS.indexOf(b.network));
  const abn = typeof body.abn === 'string' && /^[0-9]{11}$/u.test(body.abn) ? body.abn : null;
  return {
    social,
    abn,
    legalName: businessText(body.legalName, 150),
    tradingName: businessText(body.tradingName, 100),
    address: addressOf(body.address),
  };
}

/** Eleven digits as the usual `12 345 678 901`. */
export const abnShown = (abn: string): string =>
  `${abn.slice(0, 2)} ${abn.slice(2, 5)} ${abn.slice(5, 8)} ${abn.slice(8)}`;
