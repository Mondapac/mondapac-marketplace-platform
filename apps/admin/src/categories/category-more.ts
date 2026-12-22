import type { ActionAnswer, CategoryStatus } from './types.ts';

/** The More menu's actions, in the order the menu shows them. */
export type MoreKind = 'move' | 'move-products' | 'merge' | 'slug' | 'archive' | 'discard';

export interface MoreEntry {
  readonly kind: MoreKind;
  /** Off, with `reason` read under it. A kind that is not listed is not shown at all. */
  readonly disabled: boolean;
  /** A message code under `categories.page.more-reason`, or null when there is nothing to say. */
  readonly reason: string | null;
  /** The numbers the reason's words name (a depth limit, a count). */
  readonly values?: Readonly<Record<string, number>>;
  readonly tone: 'default' | 'critical';
}

export interface MoreInput {
  readonly status: CategoryStatus;
  readonly canEdit: boolean;
  readonly canRestructure: boolean;
  /** Live products that name the category itself. */
  readonly directProducts: number;
  readonly liveProducts: number;
  /** Categories directly below it (any status). */
  readonly children: number;
  readonly actions: Readonly<Record<string, ActionAnswer>>;
}

interface Denied {
  readonly code: string;
  readonly values?: Readonly<Record<string, number>>;
}

const num = (value: unknown): number | undefined => (typeof value === 'number' ? value : undefined);

/**
 * The reason an action is off when the API said so (the permission itself is never explained: the
 * action is left out without it). An unknown code gets no line.
 */
function denialCode(answer: ActionAnswer | undefined): Denied | null {
  if (answer === undefined || answer.allowed) return null;
  switch (answer.denial) {
    case 'access.acting-as-refused':
      return { code: 'acting-as' };
    case 'category.not-active':
    case 'category.not-editable':
      return { code: 'not-active' };
    case 'category.depth-exceeded': {
      const max = num(answer.details?.['max']);
      return { code: 'depth', ...(max === undefined ? {} : { values: { max } }) };
    }
    case 'category.has-subcategories': {
      const count = num(answer.details?.['count']);
      return { code: 'has-children', ...(count === undefined ? {} : { values: { count } }) };
    }
    case 'category.no-products':
      return { code: 'no-direct-products' };
    case 'category.move-in-progress':
      return { code: 'move-in-progress' };
    case 'category.not-discardable':
      return { code: 'not-discardable' };
    default:
      return null;
  }
}

const entryOf = (
  kind: MoreKind,
  denied: Denied | null,
  tone: 'default' | 'critical' = 'default',
  extra: { readonly disabled?: boolean; readonly reason?: string | null } = {},
): MoreEntry => ({
  kind,
  disabled: extra.disabled ?? denied !== null,
  reason: extra.reason ?? denied?.code ?? null,
  ...(denied?.values === undefined ? {} : { values: denied.values }),
  tone,
});

/**
 * What the More menu holds for a category, with the reason of each action that is off. No
 * permission means the action is not listed; a temporary blocker means it is listed, off, with a
 * reason. Until the API says why (a later change), only reasons the panel already knows are used:
 * the API's denial, "no products sit directly in it" and "it has subcategories". The API checks
 * every write again.
 */
export function moreEntries(input: MoreInput): readonly MoreEntry[] {
  const out: MoreEntry[] = [];
  const live = input.status === 'active' || input.status === 'hidden';
  if (!live) return out;
  const never = input.status === 'hidden' && input.liveProducts === 0 && input.children === 0;
  if (input.canRestructure) {
    out.push(entryOf('move', denialCode(input.actions['platform-category.move'])));
    const products = denialCode(input.actions['platform-category.move-products']);
    const noProducts = input.directProducts === 0;
    out.push(
      entryOf('move-products', products, 'default', {
        disabled: products !== null || noProducts,
        reason: products?.code ?? (noProducts ? 'no-direct-products' : null),
      }),
    );
    out.push(entryOf('merge', denialCode(input.actions['platform-category.merge'])));
  }
  if (input.canEdit) {
    out.push({ kind: 'slug', disabled: false, reason: null, tone: 'default' });
    // Discard is for a category that never went live; the two never appear together.
    if (never) {
      const discard = denialCode(input.actions['platform-category.discard']);
      out.push(entryOf('discard', discard, 'critical', { reason: discard?.code ?? 'never-live' }));
    }
  }
  if (input.canRestructure && !never) {
    const archive = denialCode(input.actions['platform-category.archive']);
    out.push(
      entryOf('archive', archive, 'critical', {
        disabled: archive !== null || input.children > 0,
        reason: archive?.code ?? (input.children > 0 ? 'has-children' : 'cannot-undo'),
      }),
    );
  }
  return out;
}
