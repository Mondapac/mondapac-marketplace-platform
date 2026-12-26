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
