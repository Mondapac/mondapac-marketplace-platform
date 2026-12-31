import { defineRouteMiddleware } from '@astrojs/starlight/route-data';
import { guideOf } from './guides.mjs';
import { languageOf, nameIn } from './i18n.mjs';
import { START } from './nav/index.mjs';

const linksOf = (entries) =>
  entries.flatMap((entry) => (entry.type === 'group' ? linksOf(entry.entries) : [entry]));

/** Shows only the menu of the open guide, and keeps Previous and Next inside that guide. */
export const onRequest = defineRouteMiddleware((context) => {
  const route = context.locals.starlightRoute;
  const { pathname } = context.url;
  const label = guideOf(pathname)?.label ?? nameIn(START.label, languageOf(pathname));
  const group = route.sidebar.find((entry) => entry.type === 'group' && entry.label === label);
  if (group === undefined) return;
  route.sidebar = group.entries;
  const links = linksOf(group.entries);
  const at = links.findIndex((link) => link.isCurrent);
  route.pagination = {
    prev: at > 0 ? links[at - 1] : undefined,
    next: at < 0 ? undefined : links[at + 1],
  };
});
