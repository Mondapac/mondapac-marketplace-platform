import type { ActionAnswer, CategoryStatus } from './types.ts';

/** The More menu's actions, in the order the menu shows them. */
export type MoreKind = 'move' | 'move-products' | 'merge' | 'slug' | 'archive' | 'discard';

export interface MoreEntry {
  readonly kind: MoreKind;
  /** Off, with `reason` read under it. A kind that is not listed is not shown at all. */
  readonly disabled: boolean;
  /** A message code under `categories.page.more-reason`, or null when there is nothing to say. */
  readonly reason: string | null;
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

/** The reason an action is off when the API said so (the permission itself is never explained). */
function denialCode(answer: ActionAnswer | undefined): string | null {
  if (answer === undefined || answer.allowed) return null;
  if (answer.denial === 'access.acting-as-refused') return 'acting-as';
  if (answer.denial === 'category.not-active' || answer.denial === 'category.not-editable')
    return 'not-active';
  return null;
}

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
    const move = denialCode(input.actions['platform-category.move']);
    out.push({ kind: 'move', disabled: move !== null, reason: move, tone: 'default' });
    const products = denialCode(input.actions['platform-category.move-products']);
    const noProducts = input.directProducts === 0;
    out.push({
      kind: 'move-products',
      disabled: products !== null || noProducts,
      reason: products ?? (noProducts ? 'no-direct-products' : null),
      tone: 'default',
    });
    const merge = denialCode(input.actions['platform-category.merge']);
    out.push({ kind: 'merge', disabled: merge !== null, reason: merge, tone: 'default' });
  }
  if (input.canEdit) {
    out.push({ kind: 'slug', disabled: false, reason: null, tone: 'default' });
    // Discard is for a category that never went live; the two never appear together.
    if (never)
      out.push({ kind: 'discard', disabled: false, reason: 'never-live', tone: 'critical' });
  }
  if (input.canRestructure && !never) {
    const archive = denialCode(input.actions['platform-category.archive']);
    const reason = archive ?? (input.children > 0 ? 'has-children' : 'cannot-undo');
    out.push({
      kind: 'archive',
      disabled: archive !== null || input.children > 0,
      reason,
      tone: 'critical',
    });
  }
  return out;
}
