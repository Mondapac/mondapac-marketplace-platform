import 'server-only';
import type { Metadata } from 'next';
import type { StorefrontContent } from '../storefront/types.ts';
import type { SiteSeo } from './seo-settings.ts';
import { uploadedIconUrl } from './site-icons.ts';
import type { StoreBusinessInfo } from './structured-data.ts';

// The home page's own SEO parts (SEO settings, phase 3): the verification tags and the business
// facts of its OnlineStore node.

/**
 * The Search Console and Bing Webmaster verification tags of the SEO settings. On the home page
 * only: both services read the tag from the address they verify, and no other page needs it.
 */
export function verificationOf(site: SiteSeo): Pick<Metadata, 'verification'> {
  const { google, bing } = site.verification;
  if (google === null && bing === null) return {};
  return {
    verification: {
      ...(google === null ? {} : { google }),
      ...(bing === null ? {} : { other: { 'msvalidate.01': bing } }),
    },
  };
}

/**
 * The OnlineStore node's business facts. The legal and trading names, the address and the ABN come
 * from Business details through the footer answer (footer management phase 4: one source, so the
 * footer and the markup never differ); the contact email and phone from the SEO settings; the logo
 * from the site icon.
 */
export function businessOf(site: SiteSeo, shell: StorefrontContent): StoreBusinessInfo {
  const logo = uploadedIconUrl(site, 'icon-512.png');
  const footer = shell.footer;
  return {
    organization: {
      ...site.organization,
      legalName: footer?.legalName ?? null,
      tradingName: footer?.tradingName ?? null,
      postalAddress: footer?.address ?? null,
    },
    abn: shell.footer?.abn ?? null,
    sameAs: (shell.footer?.social ?? []).map((link) => link.url),
    ...(logo === undefined || !logo.startsWith('https://') ? {} : { logo }),
  };
}
