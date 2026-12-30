import { roleLabel, type RoleTranslator } from '../team/role-label.ts';
import type { RoleRecord } from './types.ts';

/** A role's display name: a custom role by its own name, a seeded role by its seed code. */
export function roleName(t: RoleTranslator, role: RoleRecord): string {
  return roleLabel(t, role);
}

/** "admin-account" becomes "Admin account": a label for a resource without a copy key. */
export function humanise(part: string): string {
  const text = part.replace(/[-_]+/g, ' ').trim();
  return text === '' ? part : text.charAt(0).toUpperCase() + text.slice(1);
}

/** The panel's texts by a full path, as `useTranslations()` and `getTranslations()` give them. */
interface PanelTexts {
  (path: string): string;
  has(path: string): boolean;
}

/** What a permission lets its holder do ("Edit"); one without a text yet by its own key. */
export function permissionLabel(texts: PanelTexts, key: string): string {
  const action = key.split('.').slice(2);
  // messages: code-words.permission-action
  const path = `code-words.permission-action.${action.join('-')}`;
  return texts.has(path) ? texts(path) : humanise(action.join(' '));
}

/** The heading of the permissions of one resource ("Payout terms"). */
export function permissionGroup(texts: PanelTexts, resource: string): string {
  // messages: code-words.permission-group
  const path = `code-words.permission-group.${resource}`;
  return texts.has(path) ? texts(path) : humanise(resource.split('.')[1] ?? resource);
}

/** The resource a permission key belongs to: its first two parts, e.g. `identity.admin-account`. */
export function resourceOf(key: string): string {
  return key.split('.').slice(0, 2).join('.');
}

/** Permission keys grouped by resource, both sorted, for one card per resource (ux B3). */
export function groupByResource(keys: readonly string[]): [string, string[]][] {
  const groups = new Map<string, string[]>();
  for (const key of [...keys].sort()) {
    const resource = resourceOf(key);
    const list = groups.get(resource);
    if (list === undefined) groups.set(resource, [key]);
    else list.push(key);
  }
  return [...groups.entries()];
}
