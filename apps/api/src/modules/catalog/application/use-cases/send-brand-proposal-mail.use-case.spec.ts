import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { brandState, MemoryBrands } from '../../../../../test/support/catalog-brand-fakes';
import { fakeRunOnce } from '../../../../../test/support/fake-run-once';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { MailMessage } from '../../../../platform/mail/mail-transport';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { NO_EDITED_TEXTS } from '../../../../platform/mail/texts/mail-texts-in-force';
import { SendBrandProposalMail } from './send-brand-proposal-mail.use-case';

// The result mail of a seller's brand proposal (brands v2 phase 4), on both Market fixtures: the
// text per outcome, the reason and the listed brand, one send per delivery, and the skips (the
// decision no longer stands, another seller's brand, no recipient).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);
const SELLER = '01990000-0000-7000-8000-0000000000b1' as Id<'Seller'>;
const OTHER = '01990000-0000-7000-8000-0000000000b2' as Id<'Seller'>;
const id = (n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<'Brand'>;

describe.each(['AU', 'ZZ'] as const)('brand proposal mail, Market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  let events = 0;

  function rig(email: string | null = 'owner@example.test') {
    const brands = new MemoryBrands();
    const sent: MailMessage[] = [];
    const handled = new Set<string>();
    const useCase = new SendBrandProposalMail(gate, {
      unitOfWork: {
        run: <T, E>(
          _m: MarketContext,
          work: () => Promise<{ ok: true; value: T } | { ok: false; error: E }>,
        ) => work(),
        runOnce: fakeRunOnce(handled),
      },
      brands,
      ownerContacts: { emailOf: () => Promise.resolve(email) },
      mailTexts: { inForce: () => Promise.resolve(NO_EDITED_TEXTS) },
      mailTransport: {
        send: (message) => {
          sent.push(message);
          return Promise.resolve();
        },
      },
      mailSettings: {
        sender: () => ({ address: 'hello@example.test', name: 'Mondapac' }),
        zone: () => 'UTC',
      },
    });
    const delivery = (): EventDelivery => ({
      eventId:
        `01990000-0000-7000-8000-${(++events).toString(16).padStart(12, '0')}` as Id<'event'>,
      subscriber: 'catalog.brand-proposal-mail',
      attempt: 1,
    });
    return { brands, sent, useCase, delivery, system: testCallContext(market, 'system') };
  }

  it('sends the approved mail once and marks the delivery handled', async () => {
    const r = rig();
    r.brands.seed(brandState(id(1), 'Kiri Tea', { proposedBySellerId: SELLER, version: 2 }));
    const input = {
      delivery: r.delivery(),
      brandId: id(1),
      sellerId: SELLER,
      outcome: 'approved',
    };

    expect(await r.useCase.execute(r.system, input)).toEqual({
      ok: true,
      value: { code: 'brand-proposal-mail.sent' },
    });
    expect(await r.useCase.execute(r.system, input)).toEqual({
      ok: true,
      value: { code: 'brand-proposal-mail.already-handled' },
    });
    expect(r.sent[0]).toMatchObject({
      to: 'owner@example.test',
      subject: 'Your brand proposal was approved',
      family: 'account',
      marketId: code,
    });
    expect(r.sent[0]!.text).toContain('"Kiri Tea"');
  });

  it('puts the reason of a turned-down proposal in the body, never in the subject', async () => {
    const r = rig();
    r.brands.seed(
      brandState(id(2), 'Kiri Leaf', {
        proposedBySellerId: SELLER,
        status: 'archived',
        archiveReason: 'A product name, not a brand.',
      }),
    );

    const result = await r.useCase.execute(r.system, {
      delivery: r.delivery(),
      brandId: id(2),
      sellerId: SELLER,
      outcome: 'turned-down',
    });

    expect(result).toEqual({ ok: true, value: { code: 'brand-proposal-mail.sent' } });
    expect(r.sent[0]!.subject).toBe('Your brand proposal was not accepted');
    expect(r.sent[0]!.text).toContain('Reason: A product name, not a brand.');
  });

  it('names the listed brand a merged proposal joined', async () => {
    const r = rig();
    r.brands.seed(brandState(id(3), 'Kiri'));
    r.brands.seed(
      brandState(id(4), 'Kiri Co', {
        proposedBySellerId: SELLER,
        status: 'archived',
        mergedIntoId: id(3),
      }),
    );

    await r.useCase.execute(r.system, {
      delivery: r.delivery(),
      brandId: id(4),
      sellerId: SELLER,
      outcome: 'merged',
    });

    expect(r.sent[0]!.text).toContain('is now part of "Kiri"');
  });

  it.each([
    ['the brand was archived after its approval', 'approved', SELLER],
    ['the brand is another seller’s', 'turned-down', OTHER],
  ])('skips the mail when %s', async (_label, outcome, sellerId) => {
    const r = rig();
    r.brands.seed(brandState(id(5), 'Kiri', { proposedBySellerId: SELLER, status: 'archived' }));

    const result = await r.useCase.execute(r.system, {
      delivery: r.delivery(),
      brandId: id(5),
      sellerId,
      outcome,
    });

    expect(result).toEqual({
      ok: true,
      value: { code: 'brand-proposal-mail.skipped', reason: 'decision.gone' },
    });
    expect(r.sent).toHaveLength(0);
  });

  it('skips the mail when the Owner has no address to use', async () => {
    const r = rig(null);
    r.brands.seed(brandState(id(6), 'Kiri', { proposedBySellerId: SELLER }));

    const result = await r.useCase.execute(r.system, {
      delivery: r.delivery(),
      brandId: id(6),
      sellerId: SELLER,
      outcome: 'approved',
    });

    expect(result).toEqual({
      ok: true,
      value: { code: 'brand-proposal-mail.skipped', reason: 'recipient.none' },
    });
  });

  it('refuses a caller that is not the system actor', async () => {
    const r = rig();
    const result = await r.useCase.execute(testCallContext(market, 'anonymous'), {
      delivery: r.delivery(),
      brandId: id(1),
      sellerId: SELLER,
      outcome: 'approved',
    });
    expect(result.ok).toBe(false);
  });
});
