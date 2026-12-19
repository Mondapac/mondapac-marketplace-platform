import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SiteSeo } from '../src/seo/seo-settings.ts';
import type { StorefrontContent } from '../src/storefront/types.ts';

// The home page's verification tags and OnlineStore business facts (SEO settings, phase 3).

const world = vi.hoisted(() => ({ imageOrigin: 'https://img.shop.example' }));
vi.mock('../src/storefront/config.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  storefrontApiConfig: () => ({
    apiBaseUrl: 'https://api.shop.example',
    hosts: [{ origin: 'https://shop.example', host: 'shop.example', marketId: 'AU' }],
    clientAddressKey: null,
    imageOrigin: world.imageOrigin,
  }),
}));

const { DEFAULT_SITE_SEO } = await import('../src/seo/seo-settings.ts');
const { businessOf, verificationOf } = await import('../src/seo/home-seo.ts');

const VERSION = '0b1d0f5e-4c1e-4f0a-9d44-1c3a5b7e9f21';
const site = (patch: Partial<SiteSeo>): SiteSeo => ({ ...DEFAULT_SITE_SEO, ...patch });
const shell = (footer?: StorefrontContent['footer']): StorefrontContent => ({
  delivery: { label: '' },
  popularSearches: [],
  categories: [],
  sellers: [],
  home: [],
  footer,
});

afterEach(() => {
  world.imageOrigin = 'https://img.shop.example';
});

describe('verification tags', () => {
  it('gives none while the settings hold no code', () => {
    expect(verificationOf(DEFAULT_SITE_SEO)).toEqual({});
  });

  it('gives the Google tag and the Bing msvalidate.01 tag', () => {
    expect(
      verificationOf(site({ verification: { google: 'googleCode_1', bing: 'BINGCODE0123' } })),
    ).toEqual({
      verification: { google: 'googleCode_1', other: { 'msvalidate.01': 'BINGCODE0123' } },
    });
    expect(verificationOf(site({ verification: { google: null, bing: 'BINGCODE0123' } }))).toEqual({
      verification: { other: { 'msvalidate.01': 'BINGCODE0123' } },
    });
  });
});

describe('business facts', () => {
  const footer = {
    social: [{ network: 'instagram' as const, url: 'https://www.instagram.com/mondapac' }],
    abn: '53004085616',
  };

  it('takes the ABN and the links from the Social media settings and the logo from the site icon', () => {
    const facts = businessOf(
      site({ siteIcon: { marketId: 'AU', version: VERSION } }),
      shell(footer),
    );
    expect(facts.abn).toBe('53004085616');
    expect(facts.sameAs).toEqual(['https://www.instagram.com/mondapac']);
    expect(facts.logo).toBe(
      `https://img.shop.example/storefront/site-icons/AU/${VERSION}/icon-512.png`,
    );
    expect(facts.organization).toEqual({
      ...DEFAULT_SITE_SEO.organization,
      legalName: null,
      tradingName: null,
      postalAddress: null,
    });
  });

  it('takes the names and address from Business details, not from the SEO settings', () => {
    const address = {
      street: '1 Example St',
      city: 'Clontarf',
      state: 'QLD',
      postcode: '4019',
      country: 'AU',
    };
    const facts = businessOf(
      site({
        organization: {
          legalName: 'OLD SEO NAME',
          tradingName: 'Old',
          postalAddress: { ...address, city: 'Old town' },
          contactEmail: 'hello@shop.example',
          contactPhone: '+61400000000',
        },
      }),
      shell({ ...footer, legalName: 'MONDA PAC PTY LTD', tradingName: 'Mondapac', address }),
    );
    expect(facts.organization).toEqual({
      legalName: 'MONDA PAC PTY LTD',
      tradingName: 'Mondapac',
      postalAddress: address,
      contactEmail: 'hello@shop.example',
      contactPhone: '+61400000000',
    });
  });

  it('gives no logo without an uploaded icon or on a plain http origin', () => {
    expect(businessOf(DEFAULT_SITE_SEO, shell(footer)).logo).toBeUndefined();
    world.imageOrigin = 'http://img.localhost:3000';
    expect(
      businessOf(site({ siteIcon: { marketId: 'AU', version: VERSION } }), shell(footer)).logo,
    ).toBeUndefined();
  });

  it('gives no ABN and no links without the footer answer', () => {
    const facts = businessOf(DEFAULT_SITE_SEO, shell());
    expect(facts.abn).toBeNull();
    expect(facts.sameAs).toEqual([]);
  });
});
