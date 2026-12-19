import type { Temporal } from '@mondapac/shared-kernel';
import type {
  CategoryHistoryFacts,
  CategoryHistoryRevisionRecord,
} from '../ports/category-history.reader';
import type { HistoryChange, HistoryGroup } from '../history/revision-history-views';

/**
 * The revision-history wording for categories (revision history design, phase 2). A category
 * revision stores its kind, parent, reason and texts; what changed is derived by comparing it with
 * the revision before. The fields a revision does not store (slug, visibility, position, SEO,
 * menu) are read from its kind, and the slug from the retired-slug history. Pure, no I/O.
 */

const EMPTY = '—';

/** How the history names another category: its name in the Market's default locale. */
export type CategoryLabel = (id: string | null) => string;

/** What the diff needs beyond the two revisions. */
export interface CategoryDiffContext {
  readonly facts: CategoryHistoryFacts;
  readonly label: CategoryLabel;
}

const change = (
  group: HistoryGroup,
  field: string,
  label: string,
  before: string,
  after: string,
  item: string | null = null,
  locale: string | null = null,
): HistoryChange => ({ group, field, label, item, locale, before, after });

const text = (value: string | null | undefined): string =>
  value === null || value === undefined || value.trim() === '' ? EMPTY : value;

const same = (a: Temporal.Instant, b: Temporal.Instant): boolean =>
  a.epochMilliseconds === b.epochMilliseconds;

/**
 * The slug before and after a `slug-changed` revision, from the retired-slug history. Changing a
 * slug retires the old one at the revision's own instant, so the two match exactly; a revision
 * with no matching row (data from before slug history) says only that the slug changed, never
 * that it became today's slug.
 */
function slugChange(
  facts: CategoryHistoryFacts,
  at: Temporal.Instant,
): { before: string; after: string } {
  const index = facts.retiredSlugs.findIndex((entry) => same(entry.retiredAt, at));
  if (index < 0) return { before: EMPTY, after: 'Changed' };
  const later = facts.retiredSlugs[index + 1];
  return { before: facts.retiredSlugs[index]?.slug ?? EMPTY, after: later?.slug ?? facts.slug };
}

/** The changes the kind of a revision stands for, beyond what the stored fields show. */
function kindChanges(
  revision: CategoryHistoryRevisionRecord,
  context: CategoryDiffContext,
  parentChanged: boolean,
  textsChanged: boolean,
): HistoryChange[] {
  const { facts, label } = context;
  switch (revision.changeKind) {
    case 'hidden':
      return [change('settings', 'visible', 'Visible on storefront', 'Shown', 'Hidden')];
    case 'shown':
      return [change('settings', 'visible', 'Visible on storefront', 'Hidden', 'Shown')];
    case 'archived':
      return [change('settings', 'status', 'Status', 'In use', 'Archived')];
    case 'discarded':
      return [change('settings', 'status', 'Status', 'Draft', 'Discarded')];
    case 'merged': {
      const into =
        facts.status === 'merged' && facts.mergedIntoId !== null
          ? `Merged into ${label(facts.mergedIntoId)}`
          : 'Merged';
      return [change('settings', 'status', 'Status', 'In use', into)];
    }
    case 'reordered':
      return [change('settings', 'position', 'Position among siblings', EMPTY, 'Changed')];
    case 'slug-changed': {
      const slug = slugChange(facts, revision.createdAt);
      return [change('settings', 'slug', 'Slug', slug.before, slug.after)];
    }
    case 'moved':
      // A category below a moved one gets a revision for its visibility only.
      return parentChanged
        ? []
        : [
            change(
              'settings',
              'visible',
              'Visible on storefront',
              EMPTY,
              'Updated by a move above it',
            ),
          ];
    case 'details-changed':
      // SEO and the menu flag are not kept per revision: say that they changed when the texts
      // did not.
      return textsChanged
        ? []
        : [change('settings', 'details', 'SEO or menu settings', EMPTY, 'Changed')];
    default:
      return [];
  }
}

/** The text changes between two revisions, per locale: name, short description, keywords. */
function textChanges(
  previous: CategoryHistoryRevisionRecord | undefined,
  revision: CategoryHistoryRevisionRecord,
): HistoryChange[] {
  const out: HistoryChange[] = [];
  const locales = [
    ...new Set([
      ...(previous?.texts ?? []).map((entry) => entry.locale),
      ...revision.texts.map((entry) => entry.locale),
    ]),
  ].sort();
  for (const locale of locales) {
    const before = previous?.texts.find((entry) => entry.locale === locale);
    const after = revision.texts.find((entry) => entry.locale === locale);
    if (text(before?.name) !== text(after?.name)) {
      out.push(
        change(
          'translations',
          `name.${locale}`,
          'Name',
          text(before?.name),
          text(after?.name),
          null,
          locale,
        ),
      );
    }
    if (text(before?.shortDescription) !== text(after?.shortDescription)) {
      out.push(
        change(
          'translations',
          `shortDescription.${locale}`,
          'Short description',
          text(before?.shortDescription),
          text(after?.shortDescription),
          null,
          locale,
        ),
      );
    }
    const had = new Set(before?.keywords ?? []);
    const has = new Set(after?.keywords ?? []);
    for (const keyword of after?.keywords ?? []) {
      if (!had.has(keyword)) {
        out.push(
          change(
            'added',
            `keyword.${locale}.added`,
            'Keyword added',
            EMPTY,
            keyword,
            keyword,
            locale,
          ),
        );
      }
    }
    for (const keyword of before?.keywords ?? []) {
      if (!has.has(keyword)) {
        out.push(
          change(
            'removed',
            `keyword.${locale}.removed`,
            'Keyword removed',
            keyword,
            EMPTY,
            keyword,
            locale,
          ),
        );
      }
    }
  }
  return out;
}

/**
 * What changed in `revision` against `previous` (undefined for revision 1, which lists what it
 * was created with), worded for the History tab and the Changes table.
 */
export function categoryChanges(
  previous: CategoryHistoryRevisionRecord | undefined,
  revision: CategoryHistoryRevisionRecord,
  context: CategoryDiffContext,
): readonly HistoryChange[] {
  const created = previous === undefined;
  const parentChanged = created || previous.parentId !== revision.parentId;
  const settings: HistoryChange[] = [];
  if (parentChanged) {
    settings.push(
      change(
        'settings',
        'parent',
        'Parent',
        created ? EMPTY : context.label(previous.parentId),
        context.label(revision.parentId),
      ),
    );
  }
  const texts = textChanges(previous, revision);
  if (!created) settings.push(...kindChanges(revision, context, parentChanged, texts.length > 0));
  if (revision.reason !== null && revision.reason.trim() !== '') {
    settings.push(change('settings', 'reason', 'Reason', EMPTY, revision.reason));
  }
  return [...settings, ...texts];
}

/** The name of a category in `locale`, else its first name, else its slug. */
export function labelOf(
  record: { readonly slug: string; readonly names: readonly { locale: string; name: string }[] },
  locale: string,
): string {
  return (
    record.names.find((name) => name.locale === locale)?.name ??
    record.names[0]?.name ??
    record.slug
  );
}

export const TOP_LEVEL = 'Top level';
export const UNKNOWN_CATEGORY = 'A removed category';
