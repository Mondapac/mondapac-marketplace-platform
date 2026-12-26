import { guidesFor, readAudience } from '../audience.mjs';
import { GROUPS } from './nav/index.mjs';

export const audience = readAudience({ DOCS_AUDIENCE: import.meta.env.DOCS_AUDIENCE });

/** The guides of this build that have a page, each with the address of its first page. */
export const guides = guidesFor(audience).flatMap((guide) => {
  const first = GROUPS[guide.id].flatMap((group) => group.items ?? [])[0];
  return first === undefined ? [] : [{ ...guide, href: `/${first}/` }];
});

export const guideOf = (pathname) => {
  const folder = pathname.split('/')[1];
  return guides.find((guide) => guide.folder === folder);
};

const groupsAt = (pathname) => GROUPS[guideOf(pathname)?.id] ?? [];

export const iconOfGroup = (pathname, label) =>
  groupsAt(pathname).find((group) => group.label === label)?.icon;

/** The icon beside the title of a page: the one of its group in the menu. */
export const iconOfPage = (pathname) => {
  const slug = pathname.replace(/^\/|\/$/g, '');
  return groupsAt(pathname).find(
    (group) => group.items?.includes(slug) || (group.folder && slug.startsWith(`${group.folder}/`)),
  )?.icon;
};
