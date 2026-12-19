import type { FooterAdminView, FooterDocument } from './footer-form.ts';

/** A small footer document for the specs (same shape as the API's built-in footer). */
export const documentOf = (): FooterDocument => ({
  trustBar: {
    shown: true,
    items: [
      {
        id: 'certificates',
        icon: 'seal',
        title: 'Certificates checked',
        shortTitle: 'Certificates checked',
        text: 'Our team reviews each certificate.',
        shown: true,
      },
    ],
  },
  about: { text: 'Local food sellers in one place. Every product shows who made it.' },
  contact: { supportEmail: true, deliveringTo: true, socialLinks: true },
  columns: [
    {
      id: 'shop',
      title: 'Shop',
      links: [
        {
          id: 'offers',
          label: 'Offers',
          target: { kind: 'site-page', key: 'offers' },
          shown: true,
        },
        {
          id: 'browse',
          label: 'Browse products',
          target: { kind: 'site-page', key: 'browse' },
          shown: true,
        },
      ],
    },
    {
      id: 'help',
      title: 'Help',
      links: [
        {
          id: 'help-centre',
          label: 'Help centre',
          target: { kind: 'info-page', key: 'help' },
          shown: true,
        },
      ],
    },
  ],
  bottomBar: { paymentMarks: ['visa', 'apple-pay'], backToTop: true },
});

export const viewOf = (over: Partial<FooterAdminView> = {}): FooterAdminView => ({
  version: 3,
  hasDraftChanges: true,
  draft: { document: documentOf(), changedAt: '2026-12-19T01:00:00Z', changedBy: 'a1' },
  published: { version: 2, document: documentOf(), publishedAt: '2026-12-18T01:00:00Z' },
  linkStatus: { offers: 'live', browse: 'page-not-live', 'help-centre': 'live' },
  blockedFields: [],
  versions: [
    {
      version: 2,
      publishedAt: '2026-12-18T01:00:00Z',
      publishedBy: 'a1',
      restoredFrom: null,
      changed: ['about'],
    },
    {
      version: 1,
      publishedAt: '2026-12-17T01:00:00Z',
      publishedBy: 'a1',
      restoredFrom: null,
      changed: [],
    },
  ],
  defaults: documentOf(),
  choices: {
    icons: ['seal', 'truck', 'lock'],
    paymentMarks: ['visa', 'mastercard', 'amex', 'apple-pay', 'google-pay'],
    sitePages: [
      { key: 'offers', path: '/offers', live: true },
      { key: 'browse', path: '/browse', live: false },
    ],
    infoPages: [{ key: 'help', path: '/help', live: true }],
    limits: {
      trustItems: 4,
      trustTitle: 40,
      trustShortTitle: 22,
      trustText: 100,
      about: 200,
      minColumns: 2,
      maxColumns: 4,
      columnTitle: 40,
      linksPerColumn: 8,
      linkLabel: 40,
      externalUrl: 300,
    },
  },
  ...over,
});
