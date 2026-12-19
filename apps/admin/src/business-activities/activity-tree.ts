import type { ActivityBranch } from './types.ts';

// The category tree of the activity page as pure helpers: which branch is ticked, which one is
// covered by its ticked department ("inherited"), what a tick changes, and what a search keeps.

/** Whether a level-2 branch is covered by its ticked department. */
export const isInherited = (branch: ActivityBranch, ticked: ReadonlySet<string>): boolean =>
  branch.parentId !== null && ticked.has(branch.parentId);

/**
 * The links after ticking or clearing one branch. Ticking a department reaches all of it, so its
 * ticked categories are dropped (they would add nothing). A category under a ticked department
 * cannot change on its own. The order of the other links is kept.
 */
export function toggleBranch(
  links: readonly string[],
  branches: readonly ActivityBranch[],
  id: string,
  checked: boolean,
): readonly string[] {
  const branch = branches.find((entry) => entry.id === id);
  if (branch === undefined) return links;
  const ticked = new Set(links);
  if (isInherited(branch, ticked)) return links;
  if (!checked) return links.filter((link) => link !== id);
  if (ticked.has(id)) return links;
  const children =
    branch.depth === 0
      ? new Set(branches.filter((entry) => entry.parentId === id).map((entry) => entry.id))
      : new Set<string>();
  return [...links.filter((link) => !children.has(link)), id];
}

export interface DepartmentView {
  readonly department: ActivityBranch;
  readonly children: readonly ActivityBranch[];
}

/**
 * The departments with their categories, keeping what a search matches: a department that
 * matches keeps all its categories, otherwise only the matching ones (and the department is kept
 * as their heading). Case and accents are ignored.
 */
export function departmentsOf(
  branches: readonly ActivityBranch[],
  search: string,
): readonly DepartmentView[] {
  const fold = (text: string) =>
    text
      .normalize('NFKD')
      .replace(/\p{M}+/gu, '')
      .toLocaleLowerCase();
  const wanted = fold(search.trim());
  const out: DepartmentView[] = [];
  for (const department of branches.filter((entry) => entry.depth === 0)) {
    const children = branches.filter((entry) => entry.parentId === department.id);
    if (wanted === '' || fold(department.name).includes(wanted)) {
      out.push({ department, children });
      continue;
    }
    const matching = children.filter((child) => fold(child.name).includes(wanted));
    if (matching.length > 0) out.push({ department, children: matching });
  }
  return out;
}

/**
 * What a seller of the activity can pick, as the seller's category picker shows it: each ticked
 * department whole, and the ticked categories of the others under their department's name. A
 * link that is not a live branch any more is left out.
 */
export function sellerView(
  branches: readonly ActivityBranch[],
  links: readonly string[],
): readonly DepartmentView[] {
  const ticked = new Set(links);
  const out: DepartmentView[] = [];
  for (const department of branches.filter((entry) => entry.depth === 0)) {
    const children = branches.filter((entry) => entry.parentId === department.id);
    if (ticked.has(department.id)) out.push({ department, children });
    else {
      const picked = children.filter((child) => ticked.has(child.id));
      if (picked.length > 0) out.push({ department, children: picked });
    }
  }
  return out;
}

/** The links that are not live level 1 or 2 branches any more (archived, merged, moved). */
export const unknownLinks = (
  branches: readonly ActivityBranch[],
  links: readonly string[],
): readonly string[] => {
  const known = new Set(branches.map((entry) => entry.id));
  return links.filter((link) => !known.has(link));
};
