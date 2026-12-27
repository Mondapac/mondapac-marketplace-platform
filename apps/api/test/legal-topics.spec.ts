import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { AdviserLegalTopics } from '../src/modules/tax/application/adviser-legal-topics';
import type { AdviserAnswerRepository } from '../src/modules/tax/application/ports/adviser-answers';
import {
  ADVISER_TOPICS,
  type AdviserTopic,
} from '../src/modules/tax/contracts/adviser-topics.contract';
import { TOPICS_ON_HOLD } from '../src/modules/tax/domain/adviser-topic';
import { LEGAL_TOPICS } from '../src/platform/market-config/legal-topics';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { FakeUnitOfWork } from './support/pricing-fakes';
import { TEST_MARKETS } from './support/test-config';

// The lawyer's topics as the other modules ask for them (ADR-0073 decision 4.6).

describe.each(TEST_MARKETS)('the legal topics in market %s', (market) => {
  let confirmed: Set<AdviserTopic>;
  let down: boolean;
  const answers = {
    confirmed: ({ marketId }, topics) =>
      down
        ? Promise.reject(new Error('no database'))
        : Promise.resolve(
            new Set(topics.filter((topic) => marketId === market && confirmed.has(topic))),
          ),
  } as Pick<AdviserAnswerRepository, 'confirmed'> as AdviserAnswerRepository;
  const gate = new AdviserLegalTopics({ unitOfWork: new FakeUnitOfWork(), answers });
  const context = testCallContext(testMarketContext(market, PLATFORM_TENANT_ID), 'anonymous');

  beforeEach(() => {
    confirmed = new Set();
    down = false;
  });

  it.each(LEGAL_TOPICS)(
    'opens %s by its own answer only, and not while it is on hold',
    async (topic) => {
      expect(ADVISER_TOPICS).toContain(topic);
      expect(await gate.isOpen(context, topic)).toBe(false);
      confirmed = new Set(ADVISER_TOPICS.filter((other) => other !== topic));
      expect(await gate.isOpen(context, topic)).toBe(false);
      confirmed = new Set([topic]);
      expect(await gate.isOpen(context, topic)).toBe(!TOPICS_ON_HOLD.has(topic));
    },
  );

  it('is closed when the answers cannot be read', async () => {
    confirmed = new Set(ADVISER_TOPICS);
    down = true;
    for (const topic of LEGAL_TOPICS) expect(await gate.isOpen(context, topic)).toBe(false);
  });
});
