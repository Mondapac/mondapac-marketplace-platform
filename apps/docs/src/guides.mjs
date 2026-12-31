import { guidesFor, readAudience } from '../audience.mjs';
import { englishPath, languageOf, localPath, nameIn } from './i18n.mjs';
import { GROUPS } from './nav/index.mjs';

export const audience = readAudience({ DOCS_AUDIENCE: import.meta.env.DOCS_AUDIENCE });

const guides = guidesFor(audience).flatMap((guide) => {
  const first = GROUPS[guide.id].flatMap((group) => group.items ?? [])[0];
  return first === undefined ? [] : [{ ...guide, href: `/${first}/` }];
});

/** The guides of this build that have a page, with the name and first page in the language of a page. */
export const guidesAt = (pathname) => {
  const language = languageOf(pathname);
  return guides.map((guide) => ({
    ...guide,
    label: nameIn(guide.label, language),
    href: localPath(guide.href, language),
  }));
};

export const guideOf = (pathname) => {
  const folder = englishPath(pathname).split('/')[1];
  return guidesAt(pathname).find((guide) => guide.folder === folder);
};

const groupsAt = (pathname) => GROUPS[guideOf(pathname)?.id] ?? [];

export const iconOfGroup = (pathname, label) =>
  groupsAt(pathname).find((group) => nameIn(group.label, languageOf(pathname)) === label)?.icon;

/** The icon beside the title of a page: the one of its group in the menu. */
export const iconOfPage = (pathname) => {
  const slug = englishPath(pathname).replace(/^\/|\/$/g, '');
  return groupsAt(pathname).find(
    (group) => group.items?.includes(slug) || (group.folder && slug.startsWith(`${group.folder}/`)),
  )?.icon;
};
