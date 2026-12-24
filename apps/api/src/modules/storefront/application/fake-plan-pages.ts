import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PageProgram } from '../domain/plan-modules';
import type { PageRecord, PageRepository, VersionRecord } from './ports/page.repository';
import type { PlanPrograms } from './ports/plan-programs';

// The page `club` with one plan module, for the tests of every place that links to a page: a link
// to it is live only while the page is published and its program is live.

const PAGE = '01990000-0000-7000-8000-00000000c1b0' as Id<'StorefrontPage'>;
const PROGRAM = '01990000-0000-7000-8000-00000000c1b1';

export function fakePlanPages() {
  /** `asked`: how often memberships was asked; `onAsk` runs at each. */
  const state = { published: true, live: false, asked: 0, onAsk: () => undefined as void };
  const program: PageProgram = {
    id: PROGRAM,
    audience: 'buyer',
    plans: [
      {
        id: '01990000-0000-7000-8000-00000000c1b2',
        name: 'Bronze',
        description: null,
        tone: 'bronze',
        isDefault: true,
        offers: [],
        benefits: [],
        audience: null,
        entry: null,
        stay: null,
      },
    ],
  };
  const pages: Pick<PageRepository, 'publishedSystemKeys' | 'findSystemPage' | 'findPublished'> = {
    publishedSystemKeys: (_market: MarketContext, keys) =>
      Promise.resolve(state.published && keys.includes('club') ? ['club'] : []),
    findSystemPage: (_market, key) =>
      Promise.resolve(
        key === 'club'
          ? ({ id: PAGE, systemKey: key, templateKey: 'system.membership' } as PageRecord)
          : null,
      ),
    findPublished: () =>
      Promise.resolve(
        state.published
          ? ({
              placements: {
                main: [
                  {
                    id: 'cards',
                    module: 'plan-cards',
                    enabled: true,
                    config: { programId: PROGRAM },
                  },
                ],
              },
            } as unknown as VersionRecord)
          : null,
      ),
  };
  const planPrograms: PlanPrograms = {
    choices: () => Promise.resolve(null),
    preview: () => Promise.resolve(null),
    live: (_context, programId) => {
      state.asked += 1;
      state.onAsk();
      return Promise.resolve(state.live && programId === PROGRAM ? program : null);
    },
  };
  return {
    state,
    planPrograms,
    /** `deps` with this page and program beside whatever else it holds. */
    into: <D extends { readonly pages: PageRepository }>(
      deps: D,
    ): D & { planPrograms: PlanPrograms } => ({
      ...deps,
      pages: { ...deps.pages, ...pages },
      planPrograms,
    }),
  };
}
