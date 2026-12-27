import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  FakeSealer,
  InMemoryRevisions,
  TransactionalUnitOfWork,
} from '../../../../../test/support/sellers-submit-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { newPendingRevision, type BusinessFileContent } from '../../domain/business-file-revision';
import { SameOwner } from './same-owner.use-case';
import { TEST_AGREEMENT } from '../../../../../test/support/seller-agreement';

// `sameOwner` (marketing plan PR 3.6) on both Market fixtures, in memory: which files are compared
// and what an unreadable one answers. The comparison itself is in domain/owner-match.spec.ts.

const START = Temporal.Instant.from('2026-12-25T00:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(['AU', 'ZZ'] as const)('sameOwner in Market %s', (code) => {
  const ids = new SequenceIdGenerator(new FixedClock(START));
  const market: MarketContext = testMarketContext(code, 'default');
  let revisions: InMemoryRevisions;
  let sealer: FakeSealer;
  let useCase: SameOwner;

  beforeEach(() => {
    revisions = new InMemoryRevisions();
    sealer = new FakeSealer();
    const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
    const unitOfWork = new TransactionalUnitOfWork([revisions]);
    useCase = new SameOwner(gate, { unitOfWork, revisions, sealer });
  });

  /** A shop whose file, approved or still pending, names this phone. */
  const shop = async (
    phone: string,
    status: 'approved' | 'pending' | 'superseded' = 'approved',
    { sellerId = ids.next<'Seller'>(), revisionNo = 1 } = {},
  ) => {
    const content: BusinessFileContent = {
      schemaVersion: 1,
      storeName: 'Al Noor Grocer',
      businessName: 'Al Noor Pty Ltd',
      phone,
      contactEmail: null,
      address: { line1: `${phone} George St` },
      registeredAddress: null,
      identifier: null,
      registeredForIndirectTax: null,
    };
    const sealed = await sealer.seal(market, sellerId, content);
    if (!sealed.ok) throw new Error('seal failed');
    const revision = newPendingRevision({
      id: ids.next<'BusinessFileRevision'>(),
      sellerId,
      kind: 'onboarding',
      revisionNo,
      authorKind: 'seller',
      authorAccountId: ids.next<'Account'>(),
      snapshot: {
        operatingTimezone: 'Australia/Brisbane',
        serviceAreaCode: 'area-1',
        addressTimezone: 'Australia/Brisbane',
        identifierIndex: null,
        businessNameFromRegister: false,
        taxRegistration: null,
      },
      contentHash: sealed.value.contentHash,
      register: { outcome: 'not-performed', mismatches: [], checkedAt: null },
      operatingPostcode: '4109',
      agreement: TEST_AGREEMENT,
      reviewDueAt: null,
      now: START,
    });
    await revisions.add(market, { ...revision, status }, sealed.value);
    return sellerId;
  };
  const ask = (
    first: Id<'Seller'>,
    second: Id<'Seller'>,
    actor: 'system' | 'anonymous' = 'system',
  ) => useCase.execute(testCallContext(market, actor, 'same-owner-0001'), { first, second });

  it('compares the approved files of two shops', async () => {
    const [one, two, third] = [
      await shop('+61412345678'),
      await shop('0412 345 678'),
      await shop('+61733334444'),
    ];
    expect(await ask(one, two)).toEqual(ok('same'));
    expect(await ask(one, third)).toEqual(ok('different'));
    expect(await ask(one, one)).toEqual(ok('same'));
  });

  it('remembers a contact the file had before, and stays inside its Market', async () => {
    const one = await shop('+61412345678');
    const changed = await shop('+61412345678', 'superseded');
    expect(await ask(one, changed)).toEqual(ok('unknown'));
    await shop('+61733334444', 'approved', { sellerId: changed, revisionNo: 2 });
    expect(await ask(one, changed)).toEqual(ok('same'));
    const elsewhere = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
    expect(
      await useCase.execute(testCallContext(elsewhere, 'system', 'same-owner-0002'), {
        first: one,
        second: changed,
      }),
    ).toEqual(ok('unknown'));
  });

  it('does not know without an approved file or with a destroyed key, and says when it cannot read', async () => {
    const one = await shop('+61412345678');
    expect(await ask(one, await shop('+61412345678', 'pending'))).toEqual(ok('unknown'));
    const other = await shop('+61412345678');
    const open = jest.spyOn(sealer, 'open');
    open.mockResolvedValueOnce(err({ code: 'subject-key.destroyed' }) as never);
    expect(await ask(one, other)).toEqual(ok('unknown'));
    open.mockRejectedValueOnce(new Error('key service'));
    expect(await ask(one, other)).toEqual(err({ code: 'sellers.unavailable' }));
  });

  it('answers the system only', async () => {
    const [one, two] = [await shop('+61412345678'), await shop('+61412345678')];
    expect((await ask(one, two, 'anonymous')).ok).toBe(false);
    expect(await ask('x' as Id<'Seller'>, two)).toEqual(err({ code: 'validation.failed' }));
  });
});
