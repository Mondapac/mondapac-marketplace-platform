import 'server-only';
import { serverGet } from '../server/server-fetch.ts';
import { roleLabel, type RoleTranslator } from '../team/role-label.ts';
import type { TeamPage } from '../team/types.ts';
import type { TranslatorPerson } from './types.ts';

const MAX_PAGES = 20;

/**
 * The admin accounts of the Market, for the Translators card: who a scope belongs to and whom one
 * can be given. Null when the team cannot be read in full: the card then says so, and never offers
 * a part of the people as if it were all of them. The reader needs `identity.admin-account.view`.
 */
export async function readTranslatorPeople(
  t: RoleTranslator,
): Promise<readonly TranslatorPerson[] | null> {
  const people: TranslatorPerson[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query: string = after === null ? '' : `&after=${encodeURIComponent(after)}`;
    const result: Awaited<ReturnType<typeof serverGet<TeamPage>>> = await serverGet<TeamPage>(
      `identity/admin/team?limit=100${query}`,
    );
    if (result.kind !== 'ok') return null;
    for (const row of result.body.items) {
      if (row.type !== 'account') continue;
      people.push({
        accountId: row.accountId,
        name: (row.displayName ?? '').trim() || row.email,
        email: row.email,
        role: roleLabel(t, row.role),
        active: row.status === 'active',
      });
    }
    if (result.body.next === null) return people;
    after = result.body.next;
  }
  return null;
}
