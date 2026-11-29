'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import type { RoleCatalogue } from '../roles/types.ts';
import { roleLabel } from '../team/role-label.ts';

// The role names of a people request (BUG found on the BUG-005 re-test, 29 Nov 2026): a change of
// an admin's role and an admin invitation store role ids only, so the "What changed" card showed
// "Role ids" and two ids. The panel reads the role catalogue the viewer may already see on the
// Roles page (`GET identity/admin/roles`, `identity.platform-role.view`) and names each id there.
// A viewer without that key, a role deleted since and a failed read keep the id: nothing is
// guessed.

/** The kinds whose values name platform roles by id. */
export const ROLE_VALUE_KINDS: ReadonlySet<string> = new Set([
  'identity.admin-roles',
  'identity.admin-invitation',
  'identity.admin-invitation-sensitive',
]);

/** The name of each role of the catalogue: a custom role's own name, a seeded role's label. */
export function roleNamesOf(
  t: Parameters<typeof roleLabel>[0],
  catalogue: RoleCatalogue,
): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const role of catalogue.items) {
    const own = role.kind === 'custom' ? (role.name ?? '').trim() : '';
    names.set(role.roleId, own !== '' ? own : roleLabel(t, role));
  }
  return names;
}

const NONE: ReadonlyMap<string, string> = new Map();

/** The role names for a request of `kind`; empty for any other kind or until the read answers. */
export function useRoleNames(kind: string): ReadonlyMap<string, string> {
  const t = useTranslations();
  const wanted = ROLE_VALUE_KINDS.has(kind);
  const [names, setNames] = useState<ReadonlyMap<string, string>>(NONE);
  useEffect(() => {
    if (!wanted) return;
    const controller = new AbortController();
    void callApi<RoleCatalogue>(
      'GET',
      'identity/admin/roles',
      undefined,
      undefined,
      controller.signal,
    ).then((answer) => {
      if (controller.signal.aborted || !answer.ok || !Array.isArray(answer.body?.items)) return;
      setNames(roleNamesOf(t, answer.body));
    });
    return () => controller.abort();
    // The catalogue is read once per kind; `t` is only used to word what it answers.
  }, [wanted]);
  return wanted ? names : NONE;
}
