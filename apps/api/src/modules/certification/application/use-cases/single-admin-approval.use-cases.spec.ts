import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeCatalogReferences } from '../../../../../test/support/certification-claim-policy-fakes';
import { MemoryOutbox } from '../../../../../test/support/certification-fakes';
import {
  FakeRegistryCipher,
  MemoryRegistry,
  SubjectStepUp,
} from '../../../../../test/support/certification-registry-fakes';
import { RecordingAudit } from '../../../../../test/support/certification-review-fakes';
import { RecordingReview } from '../../../../../test/support/system-request-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { CERTIFICATION_TYPE_EDIT, CERTIFICATION_TYPE_VIEW } from '../../contracts/permissions';
import {
  CERTIFICATION_TYPE_APPROVAL_RULE_STEP_UP as RULE_CODE,
  CERTIFICATION_TYPE_SELF_APPROVE_STEP_UP as SELF_CODE,
} from '../../contracts/step-up';
import type { TypeRevisionContent } from '../../domain/type-revision';
import { loadBadgeArtworkKeys } from '../../infrastructure/badge-artwork-keys';
import type { RegistryDependencies } from '../registry/registry.shared';
import { TypeApprovalRuleChange } from './type-approval-rule-change.use-case';
import { TypeApprovalRuleRead } from './type-approval-rule-read.use-case';
import { TypeApproveCreation } from './type-approve-creation.use-case';
import { TypeApproveReactivation } from './type-approve-reactivation.use-case';
import { TypeCreate } from './type-create.use-case';
import { TypeDeactivate } from './type-deactivate.use-case';
import { TypeRead } from './type-read.use-case';
import { TypeRequestReactivation } from './type-request-reactivation.use-case';
import { TypeSaveRevision } from './type-save-revision.use-case';

// One admin creates and reactivates a certificate type (certificates PR 0.1; owner decision 24 Dec
// 2026): the Market's rule, the proposer's own approval with a reason and a two-step code given
// for that one proposal, and everything that still refuses. In memory, on both Market fixtures,
// with the real gate; the SQL is in test/db/certification-registry.db-spec.ts, and the subjects
// that never take this path are checked with the rule off in their own specs.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);
const T0 = Temporal.Instant.from('2026-12-24T00:00:00Z');
const REASON = 'Canary reason: the only admin';

async function unwrap<T, E>(promise: Promise<Result<T, E>>): Promise<T> {
  const result = await promise;
  if (!result.ok) throw new Error(`unexpected refusal: ${JSON.stringify(result.error)}`);
  return result.value;
}

async function refusal<T, E>(promise: Promise<Result<T, E>>): Promise<E> {
  const result = await promise;
  if (result.ok) throw new Error(`unexpected success: ${JSON.stringify(result.value)}`);
  return result.error;
}

describe('type approval rule access declarations', () => {
  it('reads with the view key and changes with the protected edit key', () => {
    expect(TypeApprovalRuleRead.access.rule).toEqual({
      kind: 'permissions',
      allOf: [CERTIFICATION_TYPE_VIEW.key],
    });
    expect(TypeApprovalRuleChange.access.rule).toEqual({
      kind: 'permissions',
      allOf: [CERTIFICATION_TYPE_EDIT.key],
    });
  });
});

describe.each(['AU', 'ZZ'] as const)('one admin and certificate types in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const locales = markets.get(market.marketId).supportedLocales;

  const contentOf = (overrides: Partial<TypeRevisionContent> = {}): TypeRevisionContent => ({
    verificationMode: 'THIRD_PARTY_DOCUMENT',
    requiresIssuerRegistry: true,
    requiresDocument: true,
    requiresExpiry: true,
    defaultBasis: 'SELLER_REQUIRED',
    autoApproveSelfDeclaration: false,
    badgeIconKey: 'text',
    locales: Object.fromEntries(
      locales.map((l) => [
        l,
        {
          name: 'Wyndrel',
          customerDescription: 'The seller holds a Wyndrel certificate the platform reviewed.',
          claimTerms: ['wyndrel', 'wyndrel seal'],
        },
      ]),
    ),
    ...overrides,
  });

  let logs: unknown[];
  beforeEach(() => {
    logs = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        logs.push(args[0]);
      });
    }
  });
  afterEach(() => jest.restoreAllMocks());

  function rig() {
    const clock = new FixedClock(T0);
    const ids = new SequenceIdGenerator(clock);
    const registry = new MemoryRegistry();
    const audit = new RecordingAudit();
    const outbox = new MemoryOutbox();
    const stepUp = new SubjectStepUp();
    const deps: RegistryDependencies = {
      unitOfWork: registry.unitOfWork,
      registry,
      catalog: new FakeCatalogReferences(),
      cipher: new FakeRegistryCipher(),
      stepUp,
      audit,
      outbox,
      clock,
      ids,
      review: new RecordingReview(),
      supportedLocales: (m) => markets.get(m.marketId).supportedLocales,
      badgeArtworkKeys: loadBadgeArtworkKeys(),
    };
    const admin = (actingAs = false): CallContext => {
      const context = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'admin',
          accountId: ids.next<'Account'>(),
          sessionId: ids.next<'Session'>(),
          sellerId: null,
        }),
      );
      return actingAs
        ? ({
            ...context,
            actor: { ...context.actor, actingAs: { accountId: 'x', sellerId: 'y' } },
          } as unknown as CallContext)
        : context;
    };
    return {
      registry,
      audit,
      outbox,
      stepUp,
      admin,
      readRule: new TypeApprovalRuleRead(gate, deps),
      changeRule: new TypeApprovalRuleChange(gate, deps),
      create: new TypeCreate(gate, { ...deps, reservedTypeCodes: () => [] }),
      save: new TypeSaveRevision(gate, deps),
      approve: new TypeApproveCreation(gate, deps),
      deactivate: new TypeDeactivate(gate, deps),
      requestReactivation: new TypeRequestReactivation(gate, deps),
      approveReactivation: new TypeApproveReactivation(gate, deps),
      read: new TypeRead(gate, deps),
    };
  }
  type Rig = ReturnType<typeof rig>;

  async function setRule(r: Rig, by: CallContext, secondAdminRequired: boolean, version: number) {
    r.stepUp.give(RULE_CODE);
    return unwrap(r.changeRule.execute(by, { secondAdminRequired, version }));
  }

  /** A type proposed by `by`, and what the panel then sends to approve it. */
  async function proposed(r: Rig, by: CallContext, typeCode = 'wyndrel') {
    const created = await unwrap(r.create.execute(by, { code: typeCode, content: contentOf() }));
    const read = await unwrap(r.read.execute(by, { typeId: created.typeId }));
    return {
      created,
      selfApproval: read.pendingCreation!.selfApproval,
      input: {
        typeId: created.typeId,
        proposalId: created.proposalId,
        version: created.proposalVersion,
        reason: REASON,
      },
    };
  }

  const statusOf = (r: Rig, typeId: string) => r.registry.state.types.get(typeId)!.status;

  describe('the rule', () => {
    it('is on until an admin changes it, with a code both ways, and each change is audited', async () => {
      const r = rig();
      const by = r.admin();
      expect(await unwrap(r.readRule.execute(by, {}))).toEqual({
        secondAdminRequired: true,
        version: 0,
        updatedAt: null,
        updatedBy: null,
      });
      expect(
        await refusal(r.changeRule.execute(by, { secondAdminRequired: false, version: 0 })),
      ).toEqual({ code: 'second-factor.required', actionKey: RULE_CODE });
      expect((await unwrap(r.readRule.execute(by, {}))).version).toBe(0);
      expect(r.audit.entries).toEqual([]);

      const accountId = by.actor.kind === 'authenticated' ? by.actor.accountId : '';
      const off = await setRule(r, by, false, 0);
      expect(off).toEqual({
        secondAdminRequired: false,
        version: 1,
        updatedAt: T0.toString(),
        updatedBy: { accountId },
      });
      expect(await unwrap(r.readRule.execute(r.admin(), {}))).toEqual(off);
      // Turning it back on needs a code of its own: the first one is spent.
      expect(
        await refusal(r.changeRule.execute(by, { secondAdminRequired: true, version: 1 })),
      ).toMatchObject({ code: 'second-factor.required' });
      await setRule(r, by, true, 1);
      const proof = {
        stepUpSessionId: SubjectStepUp.SESSION,
        stepUpVerifiedAt: SubjectStepUp.VERIFIED_AT,
      };
      expect(r.audit.entries.map((e) => [e.action, e.before, e.after])).toEqual([
        [
          'certification.type-approval-rule.changed',
          { secondAdminRequired: true },
          { secondAdminRequired: false, version: 1, ...proof },
        ],
        [
          'certification.type-approval-rule.changed',
          { secondAdminRequired: false },
          { secondAdminRequired: true, version: 2, ...proof },
        ],
      ]);
    });

    it('refuses a moved version and a malformed body, and a save of the same value costs no code', async () => {
      const r = rig();
      const by = r.admin();
      await setRule(r, by, false, 0);
      r.stepUp.give(RULE_CODE);
      expect(
        await refusal(r.changeRule.execute(by, { secondAdminRequired: true, version: 0 })),
      ).toEqual({ code: 'conflict.stale' });
      await unwrap(r.changeRule.execute(by, { secondAdminRequired: false, version: 1 }));
      expect(r.stepUp.spent).toHaveLength(1);
      expect(r.audit.entries).toHaveLength(1);
      for (const body of [
        { secondAdminRequired: 'false', version: 1 },
        { secondAdminRequired: true, version: -1 },
        { secondAdminRequired: true, version: '1' },
        null,
      ]) {
        expect(await refusal(r.changeRule.execute(by, body as never))).toMatchObject({
          code: 'validation.failed',
        });
      }
    });

    it('is not for a Login as Seller session, and one Market never sees the other', async () => {
      const r = rig();
      r.stepUp.give(RULE_CODE);
      expect(
        await refusal(
          r.changeRule.execute(r.admin(true), { secondAdminRequired: false, version: 0 }),
        ),
      ).toEqual({ code: 'access.denied' });
      await unwrap(r.changeRule.execute(r.admin(), { secondAdminRequired: false, version: 0 }));
      const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
      expect(await r.registry.typeApprovalRule(other)).toBeNull();
    });
  });

  describe('a new type', () => {
    it('with the rule on, refuses the proposer whatever they send', async () => {
      const r = rig();
      const by = r.admin();
      const p = await proposed(r, by);
      expect(p.selfApproval).toBeNull();
      r.stepUp.give(SELF_CODE, `${p.input.typeId}:${p.input.proposalId}:1`);
      expect(await refusal(r.approve.execute(by, p.input))).toEqual({
        code: 'review.second-admin-required',
      });
      expect(statusOf(r, p.input.typeId)).toBe('proposed');
      expect(r.stepUp.spent).toEqual([]);
    });

    it('with the rule off, the proposer activates it with a reason and a code for this proposal', async () => {
      const r = rig();
      const by = r.admin();
      await setRule(r, by, false, 0);
      const p = await proposed(r, by);
      const subject = `${p.input.typeId}:${p.input.proposalId}:1`;
      expect(p.selfApproval).toEqual({ actionKey: SELF_CODE, subject });
      // Another admin approves the usual way: no code is asked of them.
      const asOther = await unwrap(r.read.execute(r.admin(), { typeId: p.input.typeId }));
      expect(asOther.pendingCreation).toMatchObject({
        selfApproval: null,
        actions: { approve: { allowed: true } },
      });

      r.stepUp.give(p.selfApproval!.actionKey, p.selfApproval!.subject);
      expect(await unwrap(r.approve.execute(by, p.input))).toEqual({
        typeId: p.input.typeId,
        proposalId: p.input.proposalId,
        status: 'active',
        typeVersion: 2,
      });
      expect(statusOf(r, p.input.typeId)).toBe('active');
      expect(r.stepUp.spent.at(-1)).toEqual({ actionKey: SELF_CODE, subject });
      const entry = r.audit.entries.at(-1)!;
      expect(entry.action).toBe('certification.type.created');
      expect(entry.targetId).toBe(p.input.typeId);
      expect(entry.after).toEqual({
        proposalId: p.input.proposalId,
        proposalVersion: 1,
        revisionId: p.created.revisionId,
        decisionMode: 'single-admin',
        reasonGiven: true,
        stepUpSessionId: SubjectStepUp.SESSION,
        stepUpVerifiedAt: SubjectStepUp.VERIFIED_AT,
      });
      expect(r.registry.state.proposals.get(p.input.proposalId)).toMatchObject({
        state: 'approved',
        decisionReasonCiphertext: `d:${market.marketId}:${p.input.proposalId}:${REASON}`,
      });
      expect(r.outbox.events.map((e) => e.type)).toEqual([
        'certification.certification-type-activated.v1',
      ]);
      expect(JSON.stringify([r.audit.entries, r.outbox.events, logs])).not.toContain(REASON);
    });

    it('needs the reason and the code; without either nothing changes', async () => {
      const r = rig();
      const by = r.admin();
      await setRule(r, by, false, 0);
      const p = await proposed(r, by);
      for (const reason of [undefined, null, '   ']) {
        expect(await refusal(r.approve.execute(by, { ...p.input, reason }))).toEqual({
          code: 'validation.failed',
          fields: [{ path: 'reason', code: 'required' }],
        });
      }
      expect(
        await refusal(r.approve.execute(by, { ...p.input, reason: 'x'.repeat(501) })),
      ).toMatchObject({ fields: [{ path: 'reason', code: 'too-long' }] });
      const before = r.audit.entries.length;
      expect(await refusal(r.approve.execute(by, p.input))).toEqual({
        code: 'second-factor.required',
        actionKey: SELF_CODE,
      });
      expect(statusOf(r, p.input.typeId)).toBe('proposed');
      expect(r.registry.state.proposals.get(p.input.proposalId)).toMatchObject({
        state: 'pending',
        version: 1,
      });
      expect(r.audit.entries).toHaveLength(before);
      expect(r.outbox.events).toEqual([]);
    });

    it('refuses a code given for another type, another version, no subject, or already used', async () => {
      const r = rig();
      const by = r.admin();
      await setRule(r, by, false, 0);
      const first = await proposed(r, by);
      const second = await proposed(r, by, 'brelith');
      r.stepUp.give(SELF_CODE, second.selfApproval!.subject);
      r.stepUp.give(SELF_CODE, `${first.input.typeId}:${first.input.proposalId}:2`);
      r.stepUp.give(SELF_CODE, `${first.input.typeId}:1`);
      r.stepUp.give(SELF_CODE);
      expect(await refusal(r.approve.execute(by, first.input))).toMatchObject({
        code: 'second-factor.required',
      });
      // The code of the second type opens the second type, once.
      await unwrap(r.approve.execute(by, second.input));
      expect(await refusal(r.approve.execute(by, second.input))).toEqual({
        code: 'type.not-proposed',
      });
      expect(statusOf(r, first.input.typeId)).toBe('proposed');
    });

    it('a changed proposal is stale, and the code given for the earlier text never opens the new one', async () => {
      const r = rig();
      const by = r.admin();
      await setRule(r, by, false, 0);
      const p = await proposed(r, by);
      r.stepUp.give(SELF_CODE, p.selfApproval!.subject);
      const revised = await unwrap(
        r.save.execute(by, {
          typeId: p.input.typeId,
          version: 1,
          content: contentOf({ requiresExpiry: false }),
        }),
      );
      if (revised.outcome !== 'proposal-revised') throw new Error('expected a revised proposal');
      expect(await refusal(r.approve.execute(by, p.input))).toEqual({ code: 'conflict.stale' });
      // The new proposal starts at version 1 again: only its id tells the two apart.
      expect(revised.proposalVersion).toBe(1);
      const next = { ...p.input, proposalId: revised.proposalId };
      expect(await refusal(r.approve.execute(by, next))).toMatchObject({
        code: 'second-factor.required',
      });
      expect(await refusal(r.approve.execute(by, { ...next, version: 2 }))).toEqual({
        code: 'conflict.stale',
      });
      r.stepUp.give(SELF_CODE, `${p.input.typeId}:${revised.proposalId}:1`);
      await unwrap(r.approve.execute(by, next));
    });

    it('turning the rule on again stops a waiting self-approval', async () => {
      const r = rig();
      const by = r.admin();
      await setRule(r, by, false, 0);
      const p = await proposed(r, by);
      r.stepUp.give(SELF_CODE, p.selfApproval!.subject);
      await setRule(r, by, true, 1);
      expect(await refusal(r.approve.execute(by, p.input))).toEqual({
        code: 'review.second-admin-required',
      });
    });

    it('a second admin approves with no code and no reason, and is recorded as one', async () => {
      const r = rig();
      const by = r.admin();
      await setRule(r, by, false, 0);
      const p = await proposed(r, by);
      const second = r.admin();
      expect(await refusal(r.approve.execute(second, p.input))).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'reason', code: 'not-expected' }],
      });
      await unwrap(r.approve.execute(second, { ...p.input, reason: undefined }));
      expect(r.audit.entries.at(-1)!.after).toMatchObject({
        decisionMode: 'second-admin',
        reasonGiven: false,
        stepUpSessionId: null,
        stepUpVerifiedAt: null,
      });
    });

    it('is not for a Login as Seller session', async () => {
      const r = rig();
      const by = r.admin();
      await setRule(r, by, false, 0);
      const p = await proposed(r, by);
      const actingAs = {
        ...by,
        actor: { ...by.actor, actingAs: { accountId: 'x', sellerId: 'y' } },
      } as unknown as CallContext;
      r.stepUp.give(SELF_CODE, p.selfApproval!.subject);
      expect(await refusal(r.approve.execute(actingAs, p.input))).toEqual({
        code: 'access.denied',
      });
    });
  });

  describe('a reactivation', () => {
    async function requested(r: Rig, by: CallContext) {
      const p = await proposed(r, by);
      await unwrap(r.approve.execute(r.admin(), { ...p.input, reason: undefined }));
      await unwrap(r.deactivate.execute(by, { typeId: p.input.typeId, version: 2 }));
      const asked = await unwrap(
        r.requestReactivation.execute(by, {
          typeId: p.input.typeId,
          version: 3,
          reason: 'Sellers asked for it',
        }),
      );
      const read = await unwrap(r.read.execute(by, { typeId: p.input.typeId }));
      return {
        selfApproval: read.pendingReactivation!.selfApproval,
        input: {
          typeId: p.input.typeId,
          proposalId: asked.proposalId,
          version: 1,
          reason: REASON,
        },
      };
    }

    it('follows the rule: refused while on, and with a reason and its own code while off', async () => {
      const r = rig();
      const by = r.admin();
      const p = await requested(r, by);
      expect(p.selfApproval).toBeNull();
      expect(await refusal(r.approveReactivation.execute(by, p.input))).toEqual({
        code: 'review.second-admin-required',
      });
      await setRule(r, by, false, 0);
      const read = await unwrap(r.read.execute(by, { typeId: p.input.typeId }));
      const { actionKey, subject } = read.pendingReactivation!.selfApproval!;
      expect(subject).toBe(`${p.input.typeId}:${p.input.proposalId}:1`);
      expect(
        await refusal(r.approveReactivation.execute(by, { ...p.input, reason: undefined })),
      ).toMatchObject({ code: 'validation.failed' });
      expect(await refusal(r.approveReactivation.execute(by, p.input))).toMatchObject({
        code: 'second-factor.required',
      });
      expect(statusOf(r, p.input.typeId)).toBe('inactive');
      r.stepUp.give(actionKey, subject);
      await unwrap(r.approveReactivation.execute(by, p.input));
      expect(statusOf(r, p.input.typeId)).toBe('active');
      expect(r.audit.entries.at(-1)).toMatchObject({
        action: 'certification.type.reactivation-approved',
        targetId: p.input.typeId,
        after: {
          proposalId: p.input.proposalId,
          proposalVersion: 1,
          decisionMode: 'single-admin',
          reasonGiven: true,
          stepUpSessionId: SubjectStepUp.SESSION,
          stepUpVerifiedAt: SubjectStepUp.VERIFIED_AT,
        },
      });
      expect(JSON.stringify([r.audit.entries, r.outbox.events, logs])).not.toContain(REASON);
    });

    it('is stale when the version moved, and the code is kept for the right one', async () => {
      const r = rig();
      const by = r.admin();
      await setRule(r, by, false, 0);
      const p = await requested(r, by);
      r.stepUp.give(SELF_CODE, p.selfApproval!.subject);
      const spent = r.stepUp.spent.length;
      expect(await refusal(r.approveReactivation.execute(by, { ...p.input, version: 2 }))).toEqual({
        code: 'conflict.stale',
      });
      expect(r.stepUp.spent).toHaveLength(spent);
    });
  });
});
