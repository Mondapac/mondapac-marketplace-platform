import { FOOTER_NETWORKS, type FooterDetails, type FooterNetwork } from './types.ts';

// The footer's social links and ABN (`GET settings/public/footer`, settings module, footer pages
// phase 4). The API only answers networks that are switched on with a link; this reads the answer
// again before it reaches a page, so a bad answer shows less, never a link we did not mean: each
// link must be https on its own network's host, and the ABN eleven digits.

export const NO_FOOTER_DETAILS: FooterDetails = { social: [], abn: null };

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
  return { social, abn };
}

/** Eleven digits as the usual `12 345 678 901`. */
export const abnShown = (abn: string): string =>
  `${abn.slice(0, 2)} ${abn.slice(2, 5)} ${abn.slice(5, 8)} ${abn.slice(8)}`;
