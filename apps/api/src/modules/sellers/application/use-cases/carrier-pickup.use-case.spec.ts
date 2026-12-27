import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  FakeSealer,
  InMemoryRevisions,
  TransactionalUnitOfWork,
} from '../../../../../test/support/sellers-submit-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import {
  newPendingRevision,
  type BusinessFileContent,
  type BusinessFileRevision,
} from '../../domain/business-file-revision';
import { identifierIndexKeyOf } from '../../domain/business-identifier';
import { BuyerPickupAddressRead } from './buyer-pickup-address.use-case';
import { CarrierPickupRead } from './carrier-pickup.use-case';
import { InvoiceIdentityRead } from './invoice-identity.use-case';
import { RebookCarrierPickupRead } from './rebook-carrier-pickup.use-case';
import { TEST_AGREEMENT } from '../../../../../test/support/seller-agreement';

// `carrierPickup` (SHP-02/03) on both Market fixtures, in memory: the store name, phone and
// operating address of the approved revision for the real-time carrier, the audit row with the
// seller order and without content, and the refusals that must return nothing. It shares the
// repository and the sealer with `reviewerBusinessDetails`.

const START = Temporal.Instant.from('2026-10-14T10:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };

const CONTENT: BusinessFileContent = {
  schemaVersion: 1,
  storeName: 'Al Noor Grocer',
  businessName: 'Al Noor Pty Ltd',
  phone: '+61 7 3000 0000',
  contactEmail: 'shop@example.com',
  address: { line1: '1 George St', suburb: 'Brisbane' },
  registeredAddress: { line1: '9 Queen St', suburb: 'Brisbane' },
  identifier: { scheme: 'abn', value: '51824753556' },
  registeredForIndirectTax: true,
};

class RecordingAudit implements AuditWriter {
  readonly rows: AuditEntry[] = [];
  refuse = false;
  record(_context: CallContext, entry: AuditEntry): Promise<void> {
    if (this.refuse) return Promise.reject(new Error('audit refused'));
    this.rows.push(entry);
    return Promise.resolve();
  }
}

describe.each(['AU', 'ZZ'] as const)('carrierPickup in Market %s', (code) => {
  const clock = new FixedClock(START);
  const ids = new SequenceIdGenerator(clock);
  const market: MarketContext = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system');
  const index = identifierIndexKeyOf(new Uint8Array(32).fill(7));
  let revisions: InMemoryRevisions;
  let sealer: FakeSealer;
  let audit: RecordingAudit;
  let warn: jest.SpyInstance;
  let sellerId: Id<'Seller'>;
  let sellerOrderId: Id<'SellerOrder'>;

  const useCase = (authorisation: AuthorisationCheck = admitAll) =>
    new CarrierPickupRead(createUseCaseGate(markets, authorisation), {
      unitOfWork: new TransactionalUnitOfWork([revisions]),
      revisions,
      sealer,
      audit,
    });

  async function addRevision(
    revisionNo: number,
    status: BusinessFileRevision['status'],
    patch: Partial<BusinessFileRevision> = {},
  ): Promise<BusinessFileRevision> {
    const sealed = await sealer.seal(market, sellerId, CONTENT);
    if (!sealed.ok) throw new Error('seal failed');
    const revision = {
      ...newPendingRevision({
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
          identifierIndex: index,
          businessNameFromRegister: false,
          taxRegistration: null,
        },
        contentHash: sealed.value.contentHash,
        register: { outcome: 'not-performed', mismatches: [], checkedAt: null },
        operatingPostcode: '4109',
        agreement: TEST_AGREEMENT,
        reviewDueAt: null,
        now: START,
      }),
      status,
      ...patch,
    };
    await revisions.add(market, revision, sealed.value);
    return revision;
  }

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    revisions = new InMemoryRevisions();
    sealer = new FakeSealer();
    audit = new RecordingAudit();
    sellerId = ids.next<'Seller'>();
    sellerOrderId = ids.next<'SellerOrder'>();
  });
  afterEach(() => jest.restoreAllMocks());

  it('answers the store name, phone and operating address, and audits the read per seller order', async () => {
    const approved = await addRevision(1, 'approved');

    const result = await useCase().execute(system, { sellerId, sellerOrderId });

    expect(result).toEqual({
      ok: true,
      value: {
        sellerId,
        storeName: 'Al Noor Grocer',
        phone: '+61 7 3000 0000',
        operatingAddress: { line1: '1 George St', suburb: 'Brisbane' },
      },
    });
    // The legal name, email, registered address and identifier stay behind.
    for (const kept of ['Al Noor Pty Ltd', 'shop@example.com', '9 Queen St', '51824753556']) {
      expect(JSON.stringify(result)).not.toContain(kept);
    }
    expect(audit.rows).toEqual([
      expect.objectContaining({
        action: 'sellers.pickup-details.read-for-carrier',
        targetId: sellerId,
        after: { revisionId: approved.id, sellerOrderId },
      }),
    ]);
    expect(JSON.stringify(audit.rows)).not.toContain('Al Noor');
  });

  it('answers seller.details-not-found, with no audit row, without an approved revision', async () => {
    await addRevision(1, 'pending');

    expect(await useCase().execute(system, { sellerId, sellerOrderId })).toEqual({
      ok: false,
      error: { code: 'seller.details-not-found' },
    });
    expect(audit.rows).toHaveLength(0);
  });

  it('refuses malformed ids before any read', async () => {
    expect(await useCase().execute(system, { sellerId: 'x', sellerOrderId: 7 })).toEqual({
      ok: false,
      error: {
        code: 'validation.failed',
        fields: [
          { path: 'sellerId', code: 'format' },
          { path: 'sellerOrderId', code: 'format' },
        ],
      },
    });
  });

  it('serves the system actor only', async () => {
    await addRevision(1, 'approved');
    const admin = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );

    const result = await useCase().execute(admin, { sellerId, sellerOrderId });

    expect(!result.ok && result.error.code).toBe('access.denied');
    expect(audit.rows).toHaveLength(0);
  });

  // "Book another courier" books under the admin who asked: the same audited read, gated by
  // ordering's protected rebook key instead of the system rule.
  it('serves the rebook read to an admin the rebook key admits, and audits it the same way', async () => {
    const approved = await addRevision(1, 'approved');
    const admin = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );
    const asked: string[][] = [];
    const rebookKeyOnly: AuthorisationCheck = {
      check: (_context, declaration) => {
        const rule = declaration.rule;
        asked.push(rule.kind === 'permissions' ? [...rule.allOf] : [rule.kind]);
        return Promise.resolve({ allowed: true });
      },
    };
    const rebook = (authorisation: AuthorisationCheck) =>
      new RebookCarrierPickupRead(createUseCaseGate(markets, authorisation), {
        unitOfWork: new TransactionalUnitOfWork([revisions]),
        revisions,
        sealer,
        audit,
      });

    const read = await rebook(rebookKeyOnly).execute(admin, { sellerId, sellerOrderId });

    expect(read.ok && read.value.storeName).toBe('Al Noor Grocer');
    expect(asked).toEqual([['ordering.order.delivery-rebook']]);
    expect(audit.rows).toEqual([
      expect.objectContaining({
        action: 'sellers.pickup-details.read-for-carrier',
        after: { revisionId: approved.id, sellerOrderId },
      }),
    ]);

    const refused: AuthorisationCheck = {
      check: () => Promise.resolve({ allowed: false, denial: { code: 'access.denied' } }),
    };
    const denied = await rebook(refused).execute(admin, { sellerId, sellerOrderId });
    expect(!denied.ok && denied.error.code).toBe('access.denied');
    const system = await rebook(admitAll).execute(testCallContext(market, 'system'), {
      sellerId,
      sellerOrderId,
    });
    expect(!system.ok && system.error.code).toBe('access.denied');
    expect(audit.rows).toHaveLength(1);
  });

  // The invoice of a paid seller order (tax 3.1): the same audited read, names and number only.
  describe('for an invoice', () => {
    const invoiceRead = (scheme: string | null) =>
      new InvoiceIdentityRead(createUseCaseGate(markets, admitAll), {
        unitOfWork: new TransactionalUnitOfWork([revisions]),
        revisions,
        sealer,
        audit,
        identifierSchemes: {
          schemeOf: () =>
            scheme === null
              ? null
              : ({ scheme, display: (value: string) => `No ${value}` } as never),
        },
      });

    it('answers the names and the number of the approved details, and audits no content', async () => {
      const approved = await addRevision(1, 'approved');
      await addRevision(2, 'pending');
      const result = await invoiceRead('abn').execute(system, { sellerId, sellerOrderId });
      expect(result).toEqual({
        ok: true,
        value: {
          sellerId,
          legalName: 'Al Noor Pty Ltd',
          storeName: 'Al Noor Grocer',
          identifier: { scheme: 'abn', number: 'No 51824753556' },
        },
      });
      expect(audit.rows).toEqual([
        expect.objectContaining({
          action: 'sellers.business-identity.read-for-invoice',
          targetId: sellerId,
          after: { revisionId: approved.id, sellerOrderId },
        }),
      ]);
      expect(JSON.stringify(audit.rows)).not.toMatch(/Al Noor|51824753556/);
    });

    it.each([null, 'nzbn'])('has no number under the scheme %s', async (scheme) => {
      await addRevision(1, 'approved');
      const result = await invoiceRead(scheme).execute(system, { sellerId, sellerOrderId });
      expect(result.ok && result.value.identifier).toBeNull();
    });

    it('answers nothing when the read cannot be audited, and refuses an admin', async () => {
      await addRevision(1, 'approved');
      audit.refuse = true;
      const failed = await invoiceRead('abn')
        .execute(system, { sellerId, sellerOrderId })
        .catch(() => ({ ok: false }));
      expect(failed.ok).toBe(false);
      const admin = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'admin',
          accountId: ids.next<'Account'>(),
          sessionId: ids.next<'Session'>(),
          sellerId: null,
        }),
      );
      const denied = await invoiceRead('abn').execute(admin, { sellerId, sellerOrderId });
      expect(!denied.ok && denied.error.code).toBe('access.denied');
    });
  });

  // The buyer who collects in person (seller panel upgrade 0.2): the same audited read, address only.
  it('serves the operating address alone to a customer, audited as a read by the buyer', async () => {
    const approved = await addRevision(1, 'approved');
    await addRevision(2, 'pending');
    const actorOf = (population: 'customer' | 'seller' | 'admin') =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population,
          accountId: ids.next<'Account'>(),
          sessionId: ids.next<'Session'>(),
          sellerId: population === 'seller' ? sellerId : null,
        }),
      );
    const read = (context: CallContext) =>
      new BuyerPickupAddressRead(createUseCaseGate(markets, admitAll), {
        unitOfWork: new TransactionalUnitOfWork([revisions]),
        revisions,
        sealer,
        audit,
      }).execute(context, { sellerId, sellerOrderId });

    expect(await read(actorOf('customer'))).toEqual({
      ok: true,
      value: { sellerId, operatingAddress: { line1: '1 George St', suburb: 'Brisbane' } },
    });
    expect(audit.rows).toEqual([
      expect.objectContaining({
        action: 'sellers.pickup-address.read-by-buyer',
        targetId: sellerId,
        after: { revisionId: approved.id, sellerOrderId },
      }),
    ]);
    expect(JSON.stringify(audit.rows)).not.toContain('George');

    for (const refused of [actorOf('seller'), actorOf('admin'), system]) {
      const denied = await read(refused);
      expect(!denied.ok && denied.error.code).toBe('access.denied');
    }
    expect(audit.rows).toHaveLength(1);
    audit.refuse = true;
    expect(await read(actorOf('customer'))).toEqual({
      ok: false,
      error: { code: 'sellers.unavailable' },
    });
  });

  it('returns nothing when the audit row is refused or the content hash does not match', async () => {
    await addRevision(1, 'approved');
    audit.refuse = true;
    expect(await useCase().execute(system, { sellerId, sellerOrderId })).toEqual({
      ok: false,
      error: { code: 'sellers.unavailable' },
    });

    sellerId = ids.next<'Seller'>();
    audit.refuse = false;
    await addRevision(1, 'approved', { contentHash: 'tampered' as never });
    expect(await useCase().execute(system, { sellerId, sellerOrderId })).toEqual({
      ok: false,
      error: { code: 'sellers.unavailable' },
    });
    expect(audit.rows).toHaveLength(0);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'content-hash-mismatch', marketId: market.marketId }),
    );
  });
});
