// The side menu. Every guide has a file of its own. The admin and buyer guides find their pages by
// folder (pages-in.mjs), so two pull requests can add a page side by side. A page that is in no menu fails `pnpm --filter @mondapac/docs check`.
import { guidesFor } from '../../audience.mjs';
import { nameIn, TRANSLATIONS } from '../i18n.mjs';
import { admin } from './admin.mjs';
import { api } from './api.mjs';
import { buyer } from './buyer.mjs';
import { buyerSite } from './buyer-site.mjs';
import { developers } from './developers.mjs';
import { seller } from './seller.mjs';

/** The pages beside the home page, which belong to no guide. */
export const START = { label: 'Start here', items: ['what-is-mondapac', 'words'] };

/**
 * Groups of each guide: `{ label, icon, items: [slug] }`, or `{ label, icon, folder }` for pages made
 * from code. `icon` is one of the panels' icons (packages/ui/src/icon/icon.tsx).
 */
export const GROUPS = {
  seller,
  buyer,
  admin,
  'buyer-site': buyerSite,
  developers,
  api,
};

/** A label with its name in each language, as Starlight wants it. */
const named = (label) => ({
  label,
  translations: Object.fromEntries(
    TRANSLATIONS.map((language) => [language, nameIn(label, language)]),
  ),
});

const toStarlight = (group) => {
  const items = [...(group.items ?? [])];
  if (group.folder) items.push({ autogenerate: { directory: group.folder, collapsed: true } });
  return { ...named(group.label), collapsed: group.collapsed ?? false, items };
};

/** One top-level entry per guide; src/guide-sidebar.mjs shows only the guide that is open. */
export const sidebarFor = (audience) => [
  { ...named(START.label), items: START.items },
  ...guidesFor(audience)
    .filter((guide) => GROUPS[guide.id].length > 0)
    .map((guide) => ({ ...named(guide.label), items: GROUPS[guide.id].map(toStarlight) })),
];
