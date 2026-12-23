// The post editor's tag picker and the server's search (blog upgrade PR 1.2): the API matches what
// is typed, finds the tag named exactly that and the tags that look like it (john, Q2, 23 Dec
// 2026: any writer may create a tag inline, warned about a similar name first). The editor no
// longer reads every tag of the Market.

/** A tag as the picker shows it. */
export interface TagOption {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  /** Posts (live or open) that carry it, over its merge set; absent for a tag just created. */
  readonly posts?: number;
  /** Hidden from the picker's matches; still shown as a chip when the post has it. */
  readonly hidden?: boolean;
  /** Set when the tag was merged: the post moves to that tag at its next save. */
  readonly mergedIntoId?: string | null;
}

/** The answer of `GET blog/admin/taxonomy/tags/pick`. */
export interface TagPickAnswer {
  /** Active, shown tags not on the post that hold every word typed, those that start with it first. */
  readonly matches: readonly TagOption[];
  /** The tag named exactly what was typed (a merged one answers its successor); null: none. */
  readonly exact: TagOption | null;
  /** When the name typed is a merged tag's: that tag's name (the row says "merged from"). */
  readonly exactMergedFrom: string | null;
  /** When no tag is named exactly that: tags that look like it, at most three. */
  readonly similar: readonly TagOption[];
  /** The tags on the post, as they are, for the chips. */
  readonly picked: readonly TagOption[];
}

/** Searches the tags: the text typed and the tags already on the post. Null when it failed. */
export type SearchTags = (text: string, picked: readonly string[]) => Promise<TagPickAnswer | null>;

/** How long typing must pause before the picker asks the server. */
export const SEARCH_DELAY_MS = 150;

/** The query of the picker's request: the trimmed text (none when empty) and the picked ids. */
export function pickQuery(text: string, picked: readonly string[]): string {
  const query = new URLSearchParams();
  const name = text.trim();
  if (name !== '') query.set('q', name);
  if (picked.length > 0) query.set('ids', picked.join(','));
  return query.toString();
}

/** Every tag an answer names, so the chips keep their names after the text changes. */
export function tagsOf(answer: TagPickAnswer): TagOption[] {
  return [
    ...answer.picked,
    ...answer.matches,
    ...answer.similar,
    ...(answer.exact === null ? [] : [answer.exact]),
  ];
}
