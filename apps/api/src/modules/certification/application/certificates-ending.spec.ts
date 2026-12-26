import { ok } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import {
  AHEAD_NOW,
  aheadContext,
  aheadGate,
  aheadMarkets,
  aheadQuery,
  describeAheadAccess,
  readOnlyUnit,
} from '../../../../test/support/admin-ahead-read';
import { TEST_MARKETS } from '../../../../test/support/test-config';
import { CERTIFICATION_SELLER_CERTIFICATE_VIEW } from '../contracts/permissions';
import { ListCertificatesEnding } from './use-cases/list-certificates-ending.use-case';

// The certificates of the dashboard's "Next 7 days" (dashboard plan PR 3), on both Market fixtures.

const zoneOf = (market: MarketContext) => aheadMarkets.get(market.marketId).timezone;

describeAheadAccess(
  CERTIFICATION_SELLER_CERTIFICATE_VIEW.key,
  (gate, read) =>
    new ListCertificatesEnding(gate, {
      unitOfWork: readOnlyUnit,
      zoneOf,
      counts: { endingSellerCertificates: read },
    }),
);

describe.each(TEST_MARKETS)('certificates ending in market %s', (code) => {
  const context = aheadContext(code);
  const zone = zoneOf(context.market);
  const midnight = (days: number) =>
    AHEAD_NOW.toZonedDateTimeISO(zone)
      .toPlainDate()
      .add({ days })
      .toZonedDateTime(zone)
      .toInstant();

  it('is one row a Market day: a midnight in the day before, another zone’s in its own', async () => {
    const [first, second] = [midnight(1), midnight(3)];
    const useCase = new ListCertificatesEnding(aheadGate(), {
      unitOfWork: readOnlyUnit,
      zoneOf,
      counts: {
        endingSellerCertificates: () =>
          Promise.resolve([
            { at: first.subtract({ hours: 1 }), count: 1 },
            { at: first, count: 2 },
            { at: second.subtract({ hours: 23 }), count: 4 },
            { at: second, count: 8 },
          ]),
      },
    });
    const days = [
      { at: first.subtract({ hours: 1 }), count: 3 },
      { at: second.subtract({ hours: 23 }), count: 12 },
    ];
    expect(await useCase.execute(context, aheadQuery())).toEqual(ok({ items: days, total: 2 }));
    expect(await useCase.execute(context, { ...aheadQuery(), limit: 1 })).toEqual(
      ok({ items: days.slice(0, 1), total: 2 }),
    );
  });
});
