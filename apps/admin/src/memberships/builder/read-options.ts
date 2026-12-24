import { serverGet } from '../../server/server-fetch.ts';
import type {
  Audience,
  BuilderPlan,
  LanguageOption,
  Library,
  RefLists,
  RefOption,
} from './types.ts';

// Names for the ids and codes a draft holds. Each comes from the module that owns it, with that
// module's own key; what the admin may not read is absent and the ids show as they are.

async function optional<T>(path: string): Promise<T | null> {
  const answer = await serverGet<T>(path);
  return answer.kind === 'ok' ? answer.body : null;
}

type Names = Readonly<Record<string, { readonly name: string } | string | undefined>>;
const nameIn = (names: Names, locale: string, fallback: string): string => {
  const held = names[locale] ?? Object.values(names)[0];
  return (typeof held === 'string' ? held : held?.name) ?? fallback;
};

async function customerGroups(): Promise<readonly RefOption[] | undefined> {
  const body = await optional<{
    readonly items: readonly {
      readonly groupId: string;
      readonly name: string;
      readonly archived: boolean;
    }[];
  }>('customers/admin/groups');
  return body?.items
    .filter((group) => !group.archived)
    .map(({ groupId, name }) => ({ value: groupId, label: name }));
}

async function serviceAreas(): Promise<readonly RefOption[] | undefined> {
  const body = await optional<{
    readonly areas: readonly { readonly code: string; readonly names: Names }[];
    readonly defaultLanguage: string;
  }>('sellers/admin/service-areas/names');
  return body?.areas.map(({ code, names }) => ({
    value: code,
    label: nameIn(names, body.defaultLanguage, code),
  }));
}

async function businessActivities(): Promise<readonly RefOption[] | undefined> {
  const options: RefOption[] = [];
  let after: string | null = null;
  // The most a Market has is far below ten pages; the bound only stops a loop.
  for (let page = 0; page < 10; page += 1) {
    const body: {
      readonly items: readonly { readonly code: string; readonly names: Names }[];
      readonly nextAfterId: string | null;
      readonly locales: readonly string[];
    } | null = await optional(
      `catalog/admin/business-activities?status=active&limit=100${after === null ? '' : `&afterId=${encodeURIComponent(after)}`}`,
    );
    if (body === null) return undefined;
    for (const { code, names } of body.items) {
      options.push({ value: code, label: nameIn(names, body.locales[0] ?? 'en', code) });
    }
    after = body.nextAfterId;
    if (after === null) break;
  }
  return options;
}

/** The records the conditions of one audience may name. */
export async function readRefs(audience: Audience): Promise<RefLists> {
  const buyer = audience === 'buyer';
  const [groups, areas, activities] = await Promise.all([
    buyer ? customerGroups() : undefined,
    serviceAreas(),
    buyer ? undefined : businessActivities(),
  ]);
  return { 'customer-group': groups, 'service-area': areas, 'business-activity': activities };
}

/** The languages a plan can be written in: the Market's when readable, else those it already has. */
export async function readLanguages(
  library: Library,
  plan: BuilderPlan,
): Promise<readonly LanguageOption[]> {
  const body = await optional<{
    readonly languages: readonly {
      readonly code: string;
      readonly englishName: string;
      readonly direction: 'ltr' | 'rtl';
      readonly state: string;
    }[];
  }>('languages/admin/languages');
  const market = (body?.languages ?? [])
    .filter((each) => each.state !== 'turned-off')
    .map(({ code, englishName, direction }) => ({ code, name: englishName, direction }));
  const known = new Set(market.map((each) => each.code));
  const held = [plan.draft?.content, plan.live?.content].flatMap((content) => [
    ...Object.keys(content?.presentation.names ?? {}),
    ...Object.keys(content?.presentation.descriptions ?? {}),
  ]);
  const names = new Intl.DisplayNames(['en'], { type: 'language' });
  const rest = [...new Set([library.defaultLocale, ...held])]
    .filter((code) => !known.has(code))
    .map((code) => ({
      code,
      name: names.of(code) ?? code,
      direction: ['ar', 'fa', 'he', 'ur'].includes(code) ? ('rtl' as const) : ('ltr' as const),
    }));
  // The Market's default comes first, as on the plan's page.
  return [...rest, ...market].sort(
    (a, b) => Number(b.code === library.defaultLocale) - Number(a.code === library.defaultLocale),
  );
}
