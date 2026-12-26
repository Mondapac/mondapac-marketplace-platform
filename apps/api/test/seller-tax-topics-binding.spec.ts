import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { LateBoundUnregisteredSellersTopic } from '../src/modules/sellers/infrastructure/late-bound-unregistered-sellers-topic';
import { SellerTaxTopicsModule } from '../src/modules/sellers/seller-tax-topics.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { FakeTaxTopics } from './support/fake-tax-topics';
import { TEST_MARKETS } from './support/test-config';

// How the adviser topic of sellers without a tax registration reaches the buying gate. The other tests
// fake the gate's port, so the real binding is checked here.

describe.each(TEST_MARKETS)('the topic of unregistered sellers in market %s', (market) => {
  const context = testCallContext(
    testMarketContext(market, PLATFORM_TENANT_ID),
    'system',
    'seller-tax-topics',
  );
  const tax = new FakeTaxTopics();
  const bound = () => {
    const topic = new LateBoundUnregisteredSellersTopic();
    const binding = new SellerTaxTopicsModule(topic, tax);
    binding.onModuleInit();
    return { topic, binding };
  };

  it('cannot be read before it is bound, and is bound once', async () => {
    await expect(new LateBoundUnregisteredSellersTopic().isOpen(context)).rejects.toThrow(
      'not bound',
    );
    expect(() => bound().binding.onModuleInit()).toThrow('already bound');
  });

  it('is open by the answer of its own topic only', async () => {
    const { topic } = bound();
    tax.open = new Set(['gifts-and-credit', 'platform-discounts']);
    expect(await topic.isOpen(context)).toBe(false);
    tax.open = new Set(['unregistered-sellers']);
    expect(await topic.isOpen(context)).toBe(true);
    tax.down = true;
    await expect(topic.isOpen(context)).rejects.toThrow('tax.unavailable');
    tax.down = false;
  });
});
