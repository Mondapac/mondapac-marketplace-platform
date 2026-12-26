import { READ_PERMISSION } from '../../business-activities/types.ts';
import { serverGet } from '../../server/server-fetch.ts';
import type { ActivityOption } from './types.ts';
import { localizedEntry } from '../../shared/localized.ts';

interface ActivityPage {
  readonly items: readonly {
    readonly id: string;
    readonly code: string;
    readonly status: string;
    readonly names: Readonly<Record<string, string | { readonly name: string } | undefined>>;
  }[];
  readonly nextAfterId: string | null;
}

/**
 * The business activities of the Market by name, the retired ones too (a type may still list one).
 * Null when this admin may not read them or catalog does not answer: a type then shows that it
 * cannot name them, and they cannot be changed.
 */
export async function readActivities(
  permissionKeys: readonly string[],
  locale: string,
): Promise<readonly ActivityOption[] | null> {
  if (!permissionKeys.includes(READ_PERMISSION)) return null;
  const out: ActivityOption[] = [];
  let after: string | null = null;
  // The most a Market has is far below ten pages; the bound only stops a loop.
  for (let page = 0; page < 10; page += 1) {
    const answer: Awaited<ReturnType<typeof serverGet<ActivityPage>>> =
      await serverGet<ActivityPage>(
        `catalog/admin/business-activities?limit=100${after === null ? '' : `&afterId=${encodeURIComponent(after)}`}`,
      );
    if (answer.kind !== 'ok') return null;
    for (const { id, code, status, names } of answer.body.items) {
      const held = localizedEntry(names, locale)?.text;
      const name = typeof held === 'string' ? held : held?.name;
      out.push({ id, name: name ?? code, active: status === 'active' });
    }
    after = answer.body.nextAfterId;
    if (after === null) break;
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, locale));
}
