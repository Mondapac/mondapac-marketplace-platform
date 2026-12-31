import 'server-only';
import { getLocale } from 'next-intl/server';
import { apiGet, MAIN_READ_TIMEOUT_MS, type ApiRead } from './api.ts';
import { loadLayoutContent, type HomeContent } from './home-source.ts';
import { keepInfoAnswer } from './info-page-source.ts';
import { landingFrom } from './landing-source.ts';
import { languageQuery } from './language-query.ts';

// The two plan pages, `/club` (buyers) and `/sell/plans` (sellers): system pages made in the page
// editor (membership build PR 1.5). The API answers one only once it is published and while a
// program it shows is live; in every other case it is "no such page", so a 404 here never tells
// that a program is being prepared. The page is the same for everyone: nothing on it depends on
// who is reading.

export type PlanPageKey = 'club' | 'sell-plans';

export const PLAN_PAGES: Readonly<Record<PlanPageKey, string>> = {
  club: '/club',
  'sell-plans': '/sell/plans',
};

export type PlanPageRead =
  | {
      readonly kind: 'page';
      /** The page's own search title; empty: the site's name for the page. */
      readonly title: string;
      readonly description?: string;
      readonly noindex: boolean;
      readonly content: HomeContent;
    }
  | { readonly kind: 'none' }
  | { readonly kind: 'failed' };

/** Metadata, page and links read the same answer through the short page-read cache. */
const readPage = async (key: PlanPageKey): Promise<ApiRead<unknown>> =>
  apiGet<unknown>(`storefront/pages/${key}${languageQuery(await getLocale())}`, {
    share: keepInfoAnswer,
    timeoutMs: MAIN_READ_TIMEOUT_MS,
  });

export async function loadPlanPage(key: PlanPageKey): Promise<PlanPageRead> {
  const answer = await readPage(key);
  if (answer.kind === 'off') return { kind: 'none' };
  if (answer.kind === 'failed') {
    return answer.code === 'storefront.page-not-found' ? { kind: 'none' } : { kind: 'failed' };
  }
  const facts = landingFrom(answer.body);
  if ('kind' in facts) return { kind: 'none' };
  const content = await loadLayoutContent(
    answer,
    undefined,
    undefined,
    undefined,
    undefined,
    await getLocale(),
    true,
  );
  return { kind: 'page', ...facts, content };
}

/** Whether a link to the page opens it now; a fault shows no link. */
export const planPageIsLive = async (key: PlanPageKey): Promise<boolean> =>
  (await readPage(key)).kind === 'ok';
