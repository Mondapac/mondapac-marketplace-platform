import { Logger } from '@nestjs/common';
import { err, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeSellerDocuments } from '../../../../../test/support/seller-agreement';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { MyFileDocumentsRead } from './my-file-documents-read.use-case';

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

describe.each(['AU', 'ZZ'])('my-file.documents-read in %s', (code) => {
  const market = testMarketContext(code, 'default');
  const context = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'seller',
      accountId: '0192b3c4-0000-7000-8000-000000000002' as Id<'Account'>,
      sessionId: '0192b3c4-0000-7000-8000-000000000003' as Id<'Session'>,
      sellerId: '0192b3c4-0000-7000-8000-000000000001' as Id<'Seller'>,
    }),
  );
  const documents = new FakeSellerDocuments();
  const read = new MyFileDocumentsRead(gate, { documents });

  it('answers the published terms and both statements, each with its version', async () => {
    expect(await read.execute(context, {})).toEqual({
      ok: true,
      value: {
        sellerTerms: { versionNo: 1, publishedAt: Temporal.Instant.from('2026-10-01T00:00:00Z') },
        licenceStatement: { versionNo: 1, text: 'I have the licences my business needs.' },
        detailsStatement: { versionNo: 1, text: 'These details are true.' },
      },
    });
  });

  it('answers terms.unavailable without published terms, and sellers.unavailable when legal fails', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const other = new FakeSellerDocuments();
    const failing = new MyFileDocumentsRead(gate, { documents: other });
    other.current = err({ code: 'terms.unavailable' });
    expect(await failing.execute(context, {})).toEqual({
      ok: false,
      error: { code: 'terms.unavailable' },
    });
    other.failing = true;
    expect(await failing.execute(context, {})).toEqual({
      ok: false,
      error: { code: 'sellers.unavailable' },
    });
    jest.restoreAllMocks();
  });
});
