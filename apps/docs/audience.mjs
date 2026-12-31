import { TRANSLATIONS } from './src/i18n.mjs';

// The site is built twice from the same pages:
//   public: what a seller or a buyer may read (Home, Seller guide, Buyer guide);
//   team:   everything, with the admin, buyer site, developer and API pages.
// DOCS_AUDIENCE has no default, so a build never shows team pages by accident.
export const AUDIENCES = ['public', 'team'];

export function readAudience(env = process.env) {
  const audience = env.DOCS_AUDIENCE;
  if (!AUDIENCES.includes(audience)) {
    throw new Error(
      `DOCS_AUDIENCE must be one of ${AUDIENCES.join(', ')}, got "${audience ?? ''}"`,
    );
  }
  return audience;
}

/** The guides, in the order of the tabs. `folder` is the first part of every address of the guide. */
export const GUIDES = [
  { id: 'seller', icon: 'store', label: 'Seller guide', folder: 'seller', public: true },
  { id: 'buyer', icon: 'user', label: 'Buyer guide', folder: 'buyer', public: true },
  { id: 'admin', icon: 'sliders', label: 'Admin guide', folder: 'admin', public: false },
  { id: 'buyer-site', icon: 'globe', label: 'Buyer site', folder: 'buyer-site', public: false },
  { id: 'developers', icon: 'monitor', label: 'Developers', folder: 'developers', public: false },
  { id: 'api', icon: 'link', label: 'API reference', folder: 'api', public: false },
];

/** The guides that are translated. The pages for developers stay in English. */
export const TRANSLATED_FOLDERS = ['seller', 'buyer', 'admin', 'buyer-site'];

export const guidesFor = (audience) =>
  audience === 'team' ? GUIDES : GUIDES.filter((guide) => guide.public);

/** The files of src/content/docs that belong to an audience (glob patterns). */
export const contentPatterns = (audience) =>
  ['', ...TRANSLATIONS.map((language) => `${language}/`)].flatMap((start) => [
    `${start}*.{md,mdx}`,
    ...guidesFor(audience).map((guide) => `${start}${guide.folder}/**/*.{md,mdx}`),
  ]);
