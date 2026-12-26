import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { testAuthenticatedActor, testCallContext } from '@mondapac/shared-kernel/testing';
import {
  ACCOUNT,
  buildTransferHarness,
  EXTERNAL,
  OTHER_PAYOUT,
  OTHER_SELLER,
  PAYOUT,
  SELLER,
  T0,
} from '../../../../test/support/transfer-harness';
import type { StepUpRefusal } from '../../../platform/authz';
import type { PermitTransferRequest } from '../contracts/payments-transfer-permit.facade';
import { LastPayoutAccountChange } from './use-cases/last-payout-account-change.use-case';
import { PermitTransferAboveLimit } from './use-cases/permit-transfer-above-limit.use-case';

// One transfer above the Market's limit (accounting 0.4; design 4.7): an admin's permit opens it
// for one key, seller, amount and bank account, and for nothing else.

const ADMIN = '01990000-0000-7000-8000-0000000000ad' as Id<'Account'>;
const refused = {
  ok: true,
  value: { kind: 'refused', code: 'payments.transfer.amount-out-of-range' },
};

describe.each([['AU'], ['ZZ']] as const)('a transfer above the limit in market %s', (code) => {
  const setUp = async () => {
    const h = buildTransferHarness(code);
    await h.ready();
    const above = h.facts.max + 1n;
    const checks: { actionKey: string; subject: string | undefined }[] = [];
    const proof: { refusal: StepUpRefusal | null } = { refusal: null };
    const actorOf = (population: 'admin' | 'seller') =>
      testCallContext(
        h.market,
        testAuthenticatedActor(h.market, {
          population,
          accountId: ADMIN,
          sessionId: '01990000-0000-7000-8000-000000000061' as Id<'Session'>,
          sellerId: population === 'seller' ? (SELLER as Id<'Seller'>) : null,
        }),
        'permit-0001-abcd',
      );
    const admin = actorOf('admin');
    const useCase = new PermitTransferAboveLimit(h.gate, {
      ...h.deps,
      stepUp: {
        check: (_context, actionKey, subject) => {
          checks.push({ actionKey, subject });
          return Promise.resolve(proof.refusal === null ? ok(undefined) : err(proof.refusal));
        },
      },
    });
    const permit = (fields: Partial<PermitTransferRequest> = {}, context: CallContext = admin) =>
      useCase.execute(context, {
        instructionKey: PAYOUT,
        sellerId: SELLER as Id<'Seller'>,
        amount: { amount: above, currency: h.facts.currency },
        reason: 'order-checked',
        proofSubject: `${PAYOUT}:${above}:order-checked`,
        ...fields,
      } as PermitTransferRequest);
    const instruct = (fields: Record<string, unknown> = {}) =>
      h.useCases.instruct.execute(
        h.system,
        h.request({
          instructionKey: PAYOUT,
          amount: { amount: above, currency: h.facts.currency },
          ...fields,
        }),
      );
    const kinds = () => h.alerts().map((payload) => (payload as { kind: string }).kind);
    return { h, above, checks, proof, admin, seller: actorOf('seller'), permit, instruct, kinds };
  };

  it('goes with a permit for it, once, and tells the people who watch the money', async () => {
    const { h, above, checks, permit, instruct, kinds } = await setUp();
    expect(await permit()).toEqual({ ok: true, value: undefined });
    expect(checks).toEqual([
      {
        actionKey: 'commission-payouts.payout.approve',
        subject: `${PAYOUT}:${above}:order-checked`,
      },
    ]);
    expect(h.permits.rows).toMatchObject([
      {
        market: code,
        instructionKey: PAYOUT,
        amountMinor: above,
        limitMinor: h.facts.max,
        reason: 'order-checked',
        accountRef: ACCOUNT,
        externalAccountHmac: h.hmacOf(EXTERNAL),
        grantedBy: ADMIN,
      },
    ]);
    expect(h.deps.audit).toMatchObject({
      rows: [
        {
          action: 'payments.transfer-permit.granted',
          after: { sellerId: SELLER, payoutId: PAYOUT, reason: 'order-checked' },
        },
      ],
    });
    expect(await instruct()).toMatchObject({ ok: true, value: { kind: 'accepted' } });
    expect(kinds()).toEqual(['above-limit-executed']);
    // The same key again is the same transfer, also when the limit has moved: nothing is sent.
    expect(await instruct()).toMatchObject({ ok: true, value: { kind: 'accepted' } });
    expect(h.transferGateway.creates).toHaveLength(1);
  });

  it('refuses it without a permit', async () => {
    const { h, instruct, kinds } = await setUp();
    expect(await instruct()).toEqual(refused);
    expect(kinds()).toEqual(['amount-out-of-range']);
    expect(h.transferGateway.creates).toEqual([]);
  });

  it.each(['another payout', 'another amount', 'another seller', 'another account'] as const)(
    'refuses %s than the one permitted',
    async (what) => {
      const { h, above, permit, instruct } = await setUp();
      await permit();
      if (what === 'another payout') {
        expect(await instruct({ instructionKey: OTHER_PAYOUT })).toEqual(refused);
      }
      if (what === 'another amount') {
        const amount = { amount: above + 1n, currency: h.facts.currency };
        expect(await instruct({ amount })).toEqual(refused);
      }
      if (what === 'another seller') {
        await h.seedAccount({ accountRef: 'acct_test_0002' }, OTHER_SELLER);
        expect(await instruct({ sellerId: OTHER_SELLER })).toEqual(refused);
      }
      if (what === 'another account') {
        await h.seedAccount({ accountRef: 'acct_test_0002' });
        expect(await instruct()).toEqual(refused);
      }
      expect(h.transferGateway.creates).toEqual([]);
    },
  );

  it('refuses it to a bank account the seller put in place since, until a new permit', async () => {
    const { h, permit, instruct } = await setUp();
    await permit();
    // The change was recorded and its waiting time is over: only the permit still knows.
    await h.seedAccount({ externalAccountHmac: h.hmacOf('ba_test_other') });
    h.connect.readAnswer = ok(h.accountSnapshot({ defaultExternalAccountId: 'ba_test_other' }));
    expect(await instruct()).toEqual(refused);
    h.clock.advance({ seconds: 1 } as never);
    await permit({ reason: 'seller-confirmed', proofSubject: 'x:1:seller-confirmed' });
    expect(await instruct()).toMatchObject({ ok: true, value: { kind: 'accepted' } });
  });

  it('refuses it after its key was given up, permit or not', async () => {
    const { h, permit, instruct } = await setUp();
    await permit();
    await h.useCases.abandon.execute(h.system, PAYOUT);
    expect(await instruct()).toEqual({
      ok: true,
      value: { kind: 'refused', code: 'idempotency.key-reused' },
    });
  });

  it.each([
    ['second-factor.required', { code: 'second-factor.required', actionKey: 'x' }],
    ['access.unavailable', { code: 'access.unavailable' }],
  ] as const)('writes no permit when the code check answers %s', async (_name, refusal) => {
    const { h, proof, permit } = await setUp();
    proof.refusal = refusal as StepUpRefusal;
    expect(await permit()).toEqual({ ok: false, error: refusal });
    expect(h.permits.rows).toEqual([]);
  });

  it('refuses before the code check what cannot be permitted', async () => {
    const { h, checks, seller, permit } = await setUp();
    const amount = (value: bigint, currency: string = h.facts.currency) => ({
      amount: { amount: value, currency },
    });
    const invalid = { ok: false, error: { code: 'validation.failed' } };
    const outOfRange = { ok: false, error: { code: 'payments.transfer.amount-out-of-range' } };
    expect(await permit(amount(h.facts.max))).toEqual(outOfRange);
    expect(await permit(amount(h.facts.max + 1n, h.facts.other))).toEqual(outOfRange);
    expect(await permit({ instructionKey: 'not-a-payout' })).toEqual(invalid);
    expect(await permit({ reason: 'because' as never })).toEqual(invalid);
    // The code was given for another reason than the one to be written down.
    expect(await permit({ proofSubject: `${PAYOUT}:1:buyer-confirmed` })).toEqual(invalid);
    expect(await permit({}, seller)).toMatchObject({ ok: false, error: { code: 'access.denied' } });
    expect(checks).toEqual([]);
    expect(h.permits.rows).toEqual([]);
  });

  it('refuses a session that acts as a seller', async () => {
    const { h, admin, permit } = await setUp();
    const actingAs = {
      ...admin,
      actor: { ...admin.actor, actingAs: { sellerId: SELLER } },
    } as unknown as CallContext;
    expect(await permit({}, actingAs)).toMatchObject({ ok: false });
    expect(h.permits.rows).toEqual([]);
  });

  it.each([
    ['is not ready', { transfersActive: false, status: 'restricted' as const }],
    ['was never stamped', { externalAccountHmac: null }],
  ])('writes no permit when the account %s', async (_name, fields) => {
    const { h, permit } = await setUp();
    await h.seedAccount(fields);
    expect(await permit()).toEqual({
      ok: false,
      error: { code: 'payments.transfer.account-not-ready' },
    });
    expect(h.permits.rows).toEqual([]);
  });

  it('says when the payout account last changed, and nothing for the first one', async () => {
    const { h, admin } = await setUp();
    const last = () =>
      new LastPayoutAccountChange(h.gate, h.deps).execute(admin, {
        sellerId: SELLER as Id<'Seller'>,
      });
    expect(await last()).toEqual({ ok: true, value: null });
    const change = (id: string, kind: 'initial' | 'updated', hours: number) => ({
      id,
      kind,
      detectedAt: T0.add({ hours }),
      coolingOffUntil: null,
      sourceEventId: null,
      detectedBy: 'webhook' as const,
      externalAccountHmac: h.hmacOf(EXTERNAL),
    });
    const stored = [change('c1', 'initial', 0)];
    h.accounts.changesOf = () => Promise.resolve(stored as never);
    expect(await last()).toEqual({ ok: true, value: null });
    stored.unshift(change('c2', 'updated', 3));
    expect(await last()).toEqual({ ok: true, value: T0.add({ hours: 3 }) });
  });
});
