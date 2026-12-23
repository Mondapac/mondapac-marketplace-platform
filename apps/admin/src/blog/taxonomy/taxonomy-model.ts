// The body of a tag the way the blog API takes it. The categories' own model is
// `../categories/category-model.ts` (blog upgrade PR 2.1).

export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/u;
export const TAG_NAME_MAX = 40;

/** The body of a new tag; the address is made from the name when none is given. */
export function tagBody(name: string, slug: string): Record<string, unknown> {
  const address = slug.trim();
  return { name: name.trim(), ...(address === '' ? {} : { slug: address }) };
}
