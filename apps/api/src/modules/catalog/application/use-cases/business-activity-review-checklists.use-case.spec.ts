import { ok } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { BusinessActivityState } from '../../domain/business-activity';
import type { BusinessActivityReader } from '../ports/business-activity.reader';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import { BusinessActivityReviewChecklistsQuery } from './business-activity-review-checklists.use-case';

const ACTIVITY = '01990000-0000-7000-8000-0000000aa001' as Id<'BusinessActivity'>;
const ITEM = '01990000-0000-7000-8000-00000000c001' as Id<'ActivityChecklistItem'>;

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(['AU', 'ZZ'])('business activity review checklists in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const context = testCallContext(market, 'anonymous');
  const state = {
    id: ACTIVITY,
    code: 'butcher',
    status: 'inactive',
    description: null,
    names: [
      { locale: 'ar', name: 'جزار' },
      { locale: 'en', name: 'Butcher' },
    ],
    categoryIds: [],
    reviewChecklist: [{ id: ITEM, text: 'Food business registration seen' }],
  } as unknown as BusinessActivityState;
  const reader = {
    byIds: (_m: unknown, ids: readonly string[]) =>
      Promise.resolve(ids.includes(ACTIVITY) ? [state] : []),
  } as unknown as BusinessActivityReader;
  const unitOfWork = {
    run: (_m: unknown, work: () => Promise<unknown>) => work(),
  } as unknown as UnitOfWork;
  const policy = {
    locales: () => ({ default: 'en', supported: ['en', 'ar'] }),
  } as unknown as CatalogMarketPolicy;
  const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
  const query = () =>
    new BusinessActivityReviewChecklistsQuery(createUseCaseGate(markets, admitAll), {
      unitOfWork,
      activityReader: reader,
      policy,
    });

  it('answers the label and the items of a known activity in any status, nothing for others', async () => {
    const other = '01990000-0000-7000-8000-0000000aa002';

    const result = await query().execute(context, { activityIds: [ACTIVITY, other] });

    expect(result).toEqual(
      ok(
        new Map([
          [
            ACTIVITY,
            {
              code: 'butcher',
              name: 'Butcher',
              active: false,
              items: [{ id: ITEM, text: 'Food business registration seen' }],
            },
          ],
        ]),
      ),
    );
  });

  it('refuses a malformed id or too many ids before any read', async () => {
    expect(await query().execute(context, { activityIds: ['x'] })).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'activityIds', code: 'format' }] },
    });
    const many = Array.from(
      { length: 21 },
      (_, i) => `01990000-0000-7000-8000-0000000ab${String(i).padStart(3, '0')}`,
    );
    expect(await query().execute(context, { activityIds: many })).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'activityIds', code: 'length' }] },
    });
  });
});
