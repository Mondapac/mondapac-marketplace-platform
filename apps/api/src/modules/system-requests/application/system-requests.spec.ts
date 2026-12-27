import ExcelJS from 'exceljs';
import { Logger } from '@nestjs/common';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import { ExceljsSheetWriter, type ExportFile } from '../../../platform/list-export';
import type { AccessDeclaration } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  SYSTEM_REQUESTS_CATALOGUE_REVIEW,
  SYSTEM_REQUESTS_MARKETPLACE_REVIEW,
  SYSTEM_REQUESTS_MONEY_REVIEW,
  SYSTEM_REQUESTS_PEOPLE_REVIEW,
  SYSTEM_REQUESTS_POLICY_MANAGE,
  SYSTEM_REQUESTS_POLICY_VIEW,
  SYSTEM_REQUESTS_REQUEST_VIEW,
} from '../contracts/permissions';
import type { AppliedChange, ProposedChange } from '../contracts/recorder';
import {
  createSystemChangeRegistrar,
  IMPACT_TIMEOUT_MS,
  MAX_IMPACT_COUNT,
  type ChangeReviewArea,
  type ChangeReviewRisk,
} from '../../../platform/change-review/change-review';
import { POLICY_AREAS, RISKS, type PolicyArea, type Risk } from '../domain/areas';
import {
  SYSTEM_REQUESTS_DECIDE_HIGH_STEP_UP,
  SYSTEM_REQUESTS_POLICY_CHANGE_STEP_UP,
} from '../contracts/step-up';
import { EXPORT_TOTAL_CAP, type SystemRequestsExportDependencies } from './export-flow';
import { listRequests } from './list-flow';
import { AREA_OWNERS, type AreaOwners } from './area-owners';
import {
  changeAreaPolicy,
  DUE_DAYS_KIND,
  POLICY_AREA_KIND,
  PolicyReverter,
  SYSTEM_REQUESTS_SYSTEM_CHANGES,
} from './policy-flow';
import { approveRequest, commentOnRequest, impactOf, withdrawRequest } from './request-flow';
import { IMPACT_CACHE_TTL_MS, ImpactCache } from './impact-cache';
import { ReverterRegistry, ReverterRegistryError } from './reverter-registry';
import { SystemRequestRecorderImplementation } from './system-request-recorder';
import type { SystemRequestsDependencies } from './system-requests-dependencies';
import {
  FakeAdminNames,
  FakeStepUp,
  FakeApplier,
  FakeSubjects,
  InMemoryPolicy,
  InMemoryRequests,
} from './testing/in-memory-system-requests';
import { ApproveMatchingSystemRequests } from './use-cases/approve-matching-system-requests.use-case';
import { ApproveSystemRequest } from './use-cases/approve-system-request.use-case';
import { ApproveSystemRequests } from './use-cases/approve-system-requests.use-case';
import { ChangeAreaReviewPolicy } from './use-cases/change-area-review-policy.use-case';
import { ChangeReviewDueDays } from './use-cases/change-review-due-days.use-case';
import { CommentOnSystemRequest } from './use-cases/comment-on-system-request.use-case';
import { CountRequestsToReview } from './use-cases/count-requests-to-review.use-case';
import { CountSystemRequests } from './use-cases/count-system-requests.use-case';
import { ExportSystemRequests } from './use-cases/export-system-requests.use-case';
import { ListSystemRequests } from './use-cases/list-system-requests.use-case';
import { RejectSystemRequest } from './use-cases/reject-system-request.use-case';
import { ViewReviewPolicy } from './use-cases/view-review-policy.use-case';
import { ViewSystemRequest } from './use-cases/view-system-request.use-case';
import { WithdrawSystemRequest } from './use-cases/withdraw-system-request.use-case';

// System requests end to end in memory, on both Market fixtures (owner decisions of 15 Nov 2026):
// a change in a reviewed area stays live and opens a request; another admin who reviews the area
// approves (the change stays) or rejects (the value before returns, only if nobody changed it
// since); the author never decides their own change but may withdraw it; high risk spends a
// step-up proof; bulk approve takes low risk only; the list is a super list (views with counts,
// filters, search, page numbers with a total, or a cursor).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const MAKER = id<'Account'>(0xa1);
const CHECKER = id<'Account'>(0xa2);
const OUTSIDER = id<'Account'>(0xa3);
const STRANGER = id<'Account'>(0xa4);
/** Reviews the catalogue but may not run the actions that wait for approval there. */
const REVIEWER_ONLY = id<'Account'>(0xa5);
/** The permission the catalog module would register with its appliers in these tests. */
const DELETE_KEY = 'catalog.category.delete';
const START = Temporal.Instant.from('2026-11-15T01:00:00Z');
const SETTING = 'settings.market-setting';
/** The kind the settings module would register in each area these tests use. */
const KIND_OF = {
  catalogue: SETTING,
  people: 'settings.people-setting',
  marketplace: 'settings.listing-rule',
  money: 'settings.money-rule',
} as const;
/** The registrars of the two stand-in modules (one each, as a module creates its own once). */
const SETTINGS_REGISTRAR = createSystemChangeRegistrar('settings');
const CATALOG_REGISTRAR = createSystemChangeRegistrar('catalog');
/**
 * The flow specs let the stand-in modules register where they need to (the application's own
 * owners are checked in "the reverter registry" below).
 */
const FLOW_OWNERS: AreaOwners = {
  ...AREA_OWNERS,
  catalogue: ['settings', 'catalog'],
  people: ['settings'],
  marketplace: ['settings', 'catalog'],
  money: ['settings'],
};

type AuditEntry = Parameters<AuditWriter['record']>[1];

class Audit implements AuditWriter {
  readonly rows: (AuditEntry & { readonly market: string })[] = [];
  record(context: CallContext, entry: AuditEntry): Promise<void> {
    this.rows.push({ ...entry, market: context.market.marketId });
    return Promise.resolve();
  }
}

const VIEW = SYSTEM_REQUESTS_REQUEST_VIEW.key;
const KEYS: Readonly<Record<string, readonly string[]>> = {
  [MAKER]: [VIEW, SYSTEM_REQUESTS_CATALOGUE_REVIEW.key, SYSTEM_REQUESTS_POLICY_VIEW.key],
  [CHECKER]: [
    VIEW,
    SYSTEM_REQUESTS_CATALOGUE_REVIEW.key,
    SYSTEM_REQUESTS_PEOPLE_REVIEW.key,
    SYSTEM_REQUESTS_MARKETPLACE_REVIEW.key,
    SYSTEM_REQUESTS_MONEY_REVIEW.key,
    SYSTEM_REQUESTS_POLICY_VIEW.key,
    SYSTEM_REQUESTS_POLICY_MANAGE.key,
    DELETE_KEY,
  ],
  [OUTSIDER]: [VIEW, SYSTEM_REQUESTS_POLICY_MANAGE.key],
  [STRANGER]: [],
  [REVIEWER_ONLY]: [VIEW, SYSTEM_REQUESTS_CATALOGUE_REVIEW.key],
};
/** Keys taken from an account during a test (`${account}:${key}`), as a role change would. */
const revoked = new Set<string>();

describe.each([['AU'], ['ZZ']] as const)('system requests in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const authorisation = {
    check: (context: CallContext, declaration: AccessDeclaration) => {
      const actor = context.actor;
      const rule = declaration.rule;
      let allowed = rule.kind === 'system' ? actor.kind === 'system' : true;
      if (rule.kind === 'permissions') {
        const held = actor.kind === 'authenticated' ? (KEYS[actor.accountId] ?? []) : [];
        const account = actor.kind === 'authenticated' ? actor.accountId : '';
        allowed = rule.allOf.every(
          (key) => held.includes(key) && !revoked.has(`${account}:${key}`),
        );
      }
      return Promise.resolve(
        allowed
          ? ({ allowed: true } as const)
          : ({ allowed: false, denial: { code: 'access.denied' } } as const),
      );
    },
  };
  const gate = createUseCaseGate(markets, authorisation);
  const admin = (accountId: Id<'Account'>, ctx = market) =>
    testCallContext(
      ctx,
      testAuthenticatedActor(ctx, {
        population: 'admin',
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
    );
  const actingAs = (accountId: Id<'Account'>): CallContext => {
    const base = admin(accountId);
    return { ...base, actor: { ...base.actor, actingAs: { adminAccountId: CHECKER } } as never };
  };

  let clock: FixedClock;
  let requests: InMemoryRequests;
  let policy: InMemoryPolicy;
  let stepUp: FakeStepUp;
  let subjects: FakeSubjects;
  let applier: FakeApplier;
  let registry: ReverterRegistry;
  let audit: Audit;
  let names: FakeAdminNames;
  let deps: SystemRequestsDependencies;
  let recorder: SystemRequestRecorderImplementation;
  const useCase = <U>(type: new (g: typeof gate, d: SystemRequestsDependencies) => U) =>
    new type(gate, deps);

  beforeEach(() => {
    revoked.clear();
    clock = new FixedClock(START);
    requests = new InMemoryRequests();
    policy = new InMemoryPolicy();
    stepUp = new FakeStepUp(clock);
    subjects = new FakeSubjects();
    applier = new FakeApplier();
    registry = new ReverterRegistry(FLOW_OWNERS);
    audit = new Audit();
    names = new FakeAdminNames({ [MAKER]: 'Maryam K.', [CHECKER]: 'Ali R.' });
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      requests,
      policy,
      reverters: registry,
      authorisation,
      stepUp,
      audit,
      adminNames: names,
      ids: new SequenceIdGenerator(clock),
      clock,
      impactCache: new ImpactCache(),
    };
    for (const [area, kind] of Object.entries(KIND_OF)) {
      registry.facade.register(SETTINGS_REGISTRAR, kind, area as keyof typeof KIND_OF, subjects);
    }
    registry.register(
      SYSTEM_REQUESTS_SYSTEM_CHANGES,
      POLICY_AREA_KIND,
      'review-policy',
      new PolicyReverter(deps, POLICY_AREA_KIND),
    );
    registry.register(
      SYSTEM_REQUESTS_SYSTEM_CHANGES,
      DUE_DAYS_KIND,
      'review-policy',
      new PolicyReverter(deps, DUE_DAYS_KIND),
    );
    registry.facade.registerApplier(
      CATALOG_REGISTRAR,
      'catalog.category',
      'catalogue',
      DELETE_KEY,
      applier,
    );
    registry.facade.registerApplier(
      CATALOG_REGISTRAR,
      'catalog.listing',
      'marketplace',
      DELETE_KEY,
      applier,
    );
    registry.seal();
    recorder = new SystemRequestRecorderImplementation(deps);
  });

  /** What the catalog module would do for a delete: file a proposal, write nothing. */
  const propose = async (who: Id<'Account'>, ref: string, extra: Partial<ProposedChange> = {}) => {
    const before = { name: `Category ${ref}`, version: 3 };
    applier.set(market.marketId, ref, before);
    const proposed = await recorder.proposeChange(admin(who), {
      area: 'catalogue',
      subjectKind: 'catalog.category',
      subjectRef: ref,
      before,
      after: { action: 'delete' },
      note: 'Duplicate of Spices',
      ...extra,
    });
    if (!proposed.ok || proposed.value === null) throw new Error('expected a proposal');
    return proposed.value;
  };

  /** What the settings module would do: write the value, then open the review in the same unit. */
  const change = async (
    who: Id<'Account'>,
    ref: string,
    before: Record<string, unknown>,
    after: Record<string, unknown>,
    extra: Partial<AppliedChange> = {},
  ) => {
    subjects.set(market.marketId, ref, after);
    const area = (extra.area ?? 'catalogue') as keyof typeof KIND_OF;
    const opened = await recorder.openReview(admin(who), {
      area,
      subjectKind: KIND_OF[area],
      subjectRef: ref,
      before: before as AppliedChange['before'],
      after: after as AppliedChange['after'],
      note: 'Raise the limit for the launch week',
      ...extra,
    });
    if (!opened.ok || opened.value === null) throw new Error('expected a request');
    return opened.value;
  };

  describe('opening a request (the recorder)', () => {
    it('opens a request at the area risk, numbered per Market, due after the review period', async () => {
      const first = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      expect(first).toMatchObject({
        number: 1,
        risk: 'medium',
        reviewDueAt: START.add({ hours: 7 * 24 }),
      });
      const second = await change(MAKER, 'cart-mode', { mode: 'multi' }, { mode: 'single' });
      expect(second.number).toBe(2);
      expect(audit.rows.map((row) => row.action)).toEqual([
        'system-requests.request.opened',
        'system-requests.request.opened',
      ]);
      // The other Market keeps its own counter and sees none of these.
      const elsewhere = await recorder.openReview(admin(MAKER, other), {
        area: 'catalogue',
        subjectKind: SETTING,
        subjectRef: 'list-paging',
        before: { size: 25 },
        after: { size: 30 },
        note: 'Elsewhere',
      });
      expect(elsewhere.ok && elsewhere.value?.number).toBe(1);
      expect(await requests.find(other, first.id)).toBeNull();
    });

    it('raises the risk on request and never lowers it', async () => {
      expect((await change(MAKER, 'a', { v: 1 }, { v: 2 }, { risk: 'high' })).risk).toBe('high');
      expect((await change(MAKER, 'b', { v: 1 }, { v: 2 }, { risk: 'low' })).risk).toBe('medium');
    });

    it('opens nothing for an area that is not reviewed in the Market, or for no change', async () => {
      const off = await recorder.openReview(admin(MAKER), {
        area: 'marketplace',
        subjectKind: KIND_OF.marketplace,
        subjectRef: 'x',
        before: { v: 1 },
        after: { v: 2 },
        note: 'n',
      });
      expect(off).toEqual({ ok: true, value: null });
      // No note is needed where nothing is reviewed.
      const noNote = await recorder.openReview(admin(MAKER), {
        area: 'marketplace',
        subjectKind: KIND_OF.marketplace,
        subjectRef: 'x',
        before: { v: 1 },
        after: { v: 2 },
        note: undefined,
      });
      expect(noNote).toEqual({ ok: true, value: null });
      const same = await recorder.openReview(admin(MAKER), {
        area: 'catalogue',
        subjectKind: SETTING,
        subjectRef: 'x',
        before: { v: 1 },
        after: { v: 1 },
        note: 'n',
      });
      expect(same).toEqual({ ok: true, value: null });
      expect(requests.rows).toHaveLength(0);
    });

    it('refuses a missing note, a non-admin and an acting-as session', async () => {
      const base = {
        area: 'catalogue' as const,
        subjectKind: SETTING,
        subjectRef: 'x',
        before: { v: 1 },
        after: { v: 2 },
      };
      expect(await recorder.openReview(admin(MAKER), { ...base, note: '  ' })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'note' }] },
      });
      expect(
        await recorder.openReview(admin(MAKER), { ...base, note: 'x'.repeat(501) }),
      ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      expect(await recorder.openReview(actingAs(MAKER), { ...base, note: 'n' })).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(
        await recorder.openReview(testCallContext(market, 'system'), { ...base, note: 'n' }),
      ).toEqual({ ok: false, error: { code: 'access.denied' } });
    });

    it('throws on a programming error of the calling module', async () => {
      const base = {
        area: 'catalogue' as const,
        subjectKind: SETTING,
        subjectRef: 'x',
        before: { v: 1 },
        after: { v: 2 },
        note: 'n',
      };
      await expect(
        recorder.openReview(admin(MAKER), { ...base, subjectKind: 'catalog.unregistered' }),
      ).rejects.toThrow(TypeError);
      await expect(
        recorder.openReview(admin(MAKER), { ...base, subjectRef: 'bad key!' }),
      ).rejects.toThrow(TypeError);
      await expect(
        recorder.openReview(admin(MAKER), {
          ...base,
          after: { deep: { deeper: { deepest: { tooDeep: 1 } } } },
        }),
      ).rejects.toThrow(TypeError);
      await expect(
        recorder.openReview(admin(MAKER), { ...base, subjectKind: POLICY_AREA_KIND }),
      ).rejects.toThrow(TypeError);
      // A kind is reviewed in the area it was registered in, never filed under another one.
      await expect(recorder.openReview(admin(MAKER), { ...base, area: 'content' })).rejects.toThrow(
        TypeError,
      );
      await expect(
        recorder.openReview(admin(MAKER), { ...base, subjectKind: KIND_OF.people }),
      ).rejects.toThrow(TypeError);
      // Text in the values holds no control character (the database would grow it).
      await expect(
        recorder.openReview(admin(MAKER), { ...base, after: { v: 'a\u0000b' } }),
      ).rejects.toThrow(TypeError);
    });

    it('marks the earlier requests of the same subject as superseded', async () => {
      const first = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      const second = await change(CHECKER, 'list-paging', { size: 50 }, { size: 100 });
      expect((await requests.find(market, first.id))?.supersededBy).toBe(second.id);
      expect((await requests.find(market, second.id))?.supersededBy).toBeNull();
    });

    it('answers the area policy from a read-only unit, and the default on a failure', async () => {
      expect(await recorder.areaPolicy(admin(MAKER), 'people')).toEqual({
        enabled: true,
        risk: 'high',
      });
      expect(await recorder.areaPolicy(admin(MAKER), 'content')).toEqual({
        enabled: false,
        risk: 'low',
      });
      jest.spyOn(policy, 'area').mockRejectedValueOnce(new Error('down'));
      expect(await recorder.areaPolicy(admin(MAKER), 'money')).toEqual({
        enabled: true,
        risk: 'high',
      });
    });
  });

  describe('decisions', () => {
    it('lets another reviewer of the area approve; the change stays live', async () => {
      const opened = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      const approved = await useCase(ApproveSystemRequest).execute(admin(CHECKER), {
        requestId: opened.id,
      });
      expect(approved).toMatchObject({
        ok: true,
        value: {
          status: 'approved',
          decision: 'approved',
          decidedBy: CHECKER,
          actions: ['open', 'copy-link'],
        },
      });
      expect(subjects.get(market.marketId, 'list-paging')).toEqual({ size: 50 });
      expect(stepUp.spent).toEqual([]);
      const again = await useCase(ApproveSystemRequest).execute(admin(CHECKER), {
        requestId: opened.id,
      });
      expect(again).toEqual({ ok: false, error: { code: 'system-requests.decided' } });
      expect(audit.rows.at(-1)).toMatchObject({ action: 'system-requests.request.approved' });
    });

    it('never lets the author decide their own change (maker-checker)', async () => {
      const opened = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      expect(
        await useCase(ApproveSystemRequest).execute(admin(MAKER), { requestId: opened.id }),
      ).toEqual({ ok: false, error: { code: 'system-requests.own-request' } });
      expect(
        await useCase(RejectSystemRequest).execute(admin(MAKER), {
          requestId: opened.id,
          reason: 'mine',
        }),
      ).toEqual({ ok: false, error: { code: 'system-requests.own-request' } });
    });

    it('never lets a reviewer decide a change about themselves (separation of duties)', async () => {
      const opened = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      subjects.interested.add(`${CHECKER}:list-paging`);
      expect(
        await useCase(ApproveSystemRequest).execute(admin(CHECKER), { requestId: opened.id }),
      ).toEqual({ ok: false, error: { code: 'system-requests.own-subject' } });
      expect(
        await useCase(RejectSystemRequest).execute(admin(CHECKER), {
          requestId: opened.id,
          reason: 'Not mine to keep',
        }),
      ).toEqual({ ok: false, error: { code: 'system-requests.own-subject' } });
      // Nothing was reverted and the request stays open.
      expect(subjects.reverts).toEqual([]);
      expect(subjects.get(market.marketId, 'list-paging')).toEqual({ size: 50 });
      const view = await useCase(ViewSystemRequest).execute(admin(CHECKER), {
        requestId: opened.id,
      });
      expect(view.ok && view.value.status).toBe('open');
      // The author may still withdraw: the check guards decisions by others only.
      subjects.interested.add(`${MAKER}:list-paging`);
      expect(
        await useCase(WithdrawSystemRequest).execute(admin(MAKER), {
          requestId: opened.id,
          reason: 'Wrong Market',
        }),
      ).toMatchObject({ ok: true, value: { status: 'reverted', decision: 'withdrawn' } });
    });

    it('decides as before where the owning module declares no conflict check', async () => {
      const opened = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      subjects.interested.add(`${CHECKER}:list-paging`);
      // A module whose reverter has no `isInterested` (the check is optional on the port).
      Object.defineProperty(subjects, 'isInterested', { value: undefined });
      expect(
        await useCase(ApproveSystemRequest).execute(admin(CHECKER), { requestId: opened.id }),
      ).toMatchObject({ ok: true, value: { status: 'approved' } });
    });

    it('refuses an admin without the area review key, and one without the queue key', async () => {
      const opened = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      expect(
        await useCase(ApproveSystemRequest).execute(admin(OUTSIDER), { requestId: opened.id }),
      ).toEqual({ ok: false, error: { code: 'system-requests.not-reviewer' } });
      expect(
        await useCase(ApproveSystemRequest).execute(admin(STRANGER), { requestId: opened.id }),
      ).toMatchObject({ ok: false, error: { code: 'access.denied' } });
      expect(await useCase(ListSystemRequests).execute(admin(STRANGER), {})).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
    });

    it('logs every refused decision with its correlation id, and writes no audit row for it', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        const opened = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
        const proposal = await propose(MAKER, 'p1');
        const rows = audit.rows.length;
        const author = admin(MAKER);
        const outsider = admin(OUTSIDER);
        const checker = admin(CHECKER);
        const stranger = admin(STRANGER);
        const reason = 'Not this one';
        expect(
          await useCase(ApproveSystemRequest).execute(author, { requestId: opened.id }),
        ).toEqual({ ok: false, error: { code: 'system-requests.own-request' } });
        expect(
          await useCase(ApproveSystemRequest).execute(author, { requestId: proposal.id }),
        ).toEqual({ ok: false, error: { code: 'system-requests.own-request' } });
        expect(
          await useCase(RejectSystemRequest).execute(outsider, { requestId: opened.id, reason }),
        ).toEqual({ ok: false, error: { code: 'system-requests.not-reviewer' } });
        expect(
          await useCase(WithdrawSystemRequest).execute(checker, { requestId: opened.id, reason }),
        ).toEqual({ ok: false, error: { code: 'system-requests.not-author' } });
        subjects.interested.add(`${CHECKER}:list-paging`);
        expect(
          await useCase(ApproveSystemRequest).execute(checker, { requestId: opened.id }),
        ).toEqual({ ok: false, error: { code: 'system-requests.own-subject' } });
        // A caller the gate refuses is logged by the gate itself.
        expect(
          await useCase(ApproveSystemRequest).execute(stranger, { requestId: opened.id }),
        ).toMatchObject({ ok: false, error: { code: 'access.denied' } });

        expect(audit.rows).toHaveLength(rows);
        const logged = warn.mock.calls.map(([entry]) => entry as Record<string, unknown>);
        const refusal = (
          context: CallContext,
          code: string,
          decision: string,
          requestId: Id<'SystemRequest'>,
        ) => ({
          msg: 'system-requests.decision-refused',
          code,
          decision,
          requestId,
          actorId: context.actor.kind === 'authenticated' ? context.actor.accountId : null,
          marketId: market.marketId,
          correlationId: context.correlationId,
        });
        expect(logged.filter((entry) => entry?.msg === 'system-requests.decision-refused')).toEqual(
          [
            refusal(author, 'system-requests.own-request', 'approve', opened.id),
            refusal(author, 'system-requests.own-request', 'approve', proposal.id),
            refusal(outsider, 'system-requests.not-reviewer', 'reject', opened.id),
            refusal(checker, 'system-requests.not-author', 'withdraw', opened.id),
            refusal(checker, 'system-requests.own-subject', 'approve', opened.id),
          ],
        );
        expect(logged.filter((entry) => entry?.msg === 'access.denied')).toEqual([
          expect.objectContaining({
            useCase: 'system-requests.approve-system-request',
            actorId: STRANGER,
            correlationId: stranger.correlationId,
          }),
        ]);
        expect(
          new Set(
            logged
              .filter((entry) => entry?.msg === 'system-requests.decision-refused')
              .map((entry) => entry.correlationId),
          ).has(undefined),
        ).toBe(false);
      } finally {
        warn.mockRestore();
      }
    });

    it('logs a bulk approval refused for want of the area review key', async () => {
      policy.areaRows.set(`${market.marketId}:marketplace`, {
        area: 'marketplace',
        enabled: true,
        risk: 'low',
        version: 1,
        updatedAt: START,
        updatedBy: CHECKER,
      });
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        const low = await change(MAKER, 'a', { v: 1 }, { v: 2 }, { area: 'marketplace' });
        const reviewerOnly = admin(REVIEWER_ONLY);
        expect(
          await useCase(ApproveSystemRequests).execute(reviewerOnly, { requestIds: [low.id] }),
        ).toEqual({
          ok: true,
          value: [{ requestId: low.id, outcome: 'system-requests.not-reviewer' }],
        });
        expect(
          warn.mock.calls
            .map(([entry]) => entry as Record<string, unknown>)
            .filter((entry) => entry?.msg === 'system-requests.decision-refused'),
        ).toEqual([
          expect.objectContaining({
            code: 'system-requests.not-reviewer',
            decision: 'bulk-approve',
            requestId: low.id,
            actorId: REVIEWER_ONLY,
            correlationId: reviewerOnly.correlationId,
          }),
        ]);
      } finally {
        warn.mockRestore();
      }
    });

    it('refuses every write in an acting-as session', async () => {
      const opened = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      expect(await approveRequest(deps, actingAs(CHECKER), { requestId: opened.id })).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(
        await withdrawRequest(deps, actingAs(MAKER), { requestId: opened.id, reason: 'x' }),
      ).toEqual({ ok: false, error: { code: 'access.denied' } });
      expect(
        await commentOnRequest(deps, actingAs(CHECKER), { requestId: opened.id, body: 'x' }),
      ).toEqual({ ok: false, error: { code: 'access.denied' } });
      expect(await listRequests(deps, actingAs(CHECKER), {})).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
    });

    it('needs a fresh step-up proof for a high-risk decision, and spends it once', async () => {
      const opened = await change(
        MAKER,
        'payout-hold',
        { days: 2 },
        { days: 0 },
        {
          area: 'people',
        },
      );
      expect(opened.risk).toBe('high');
      expect(
        await useCase(ApproveSystemRequest).execute(admin(CHECKER), { requestId: opened.id }),
      ).toEqual({
        ok: false,
        error: { code: 'second-factor.required', actionKey: SYSTEM_REQUESTS_DECIDE_HIGH_STEP_UP },
      });
      stepUp.grant(CHECKER, SYSTEM_REQUESTS_DECIDE_HIGH_STEP_UP);
      const approved = await useCase(ApproveSystemRequest).execute(admin(CHECKER), {
        requestId: opened.id,
      });
      expect(approved.ok).toBe(true);
      expect(stepUp.spent).toEqual([
        { account: CHECKER, action: SYSTEM_REQUESTS_DECIDE_HIGH_STEP_UP },
      ]);
      expect(audit.rows.at(-1)).toMatchObject({
        action: 'system-requests.request.approved',
        after: { stepUpSessionId: id<'Session'>(0x61) },
      });
    });

    it('rejects with a reason and restores the value before', async () => {
      const opened = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      expect(
        await useCase(RejectSystemRequest).execute(admin(CHECKER), {
          requestId: opened.id,
          reason: '',
        }),
      ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      const rejected = await useCase(RejectSystemRequest).execute(admin(CHECKER), {
        requestId: opened.id,
        reason: 'Too large for phones',
      });
      expect(rejected).toMatchObject({
        ok: true,
        value: { status: 'reverted', decision: 'rejected', decisionReason: 'Too large for phones' },
      });
      expect(subjects.get(market.marketId, 'list-paging')).toEqual({ size: 25 });
      const lines = await requests.activity(market, opened.id);
      expect(lines.map((line) => line.kind)).toEqual(['applied', 'rejected']);
    });

    it('reverts in a serializable unit, so a reverter can keep a counted guard (HF8)', async () => {
      const opened = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      const units = (deps.unitOfWork as FakeUnitOfWork).units;
      await useCase(ApproveSystemRequest).execute(admin(CHECKER), { requestId: opened.id });
      expect(units.at(-1)?.options).toEqual({});
      const again = await change(MAKER, 'list-paging', { size: 50 }, { size: 75 });
      await useCase(RejectSystemRequest).execute(admin(CHECKER), {
        requestId: again.id,
        reason: 'No',
      });
      expect(units.at(-1)?.options).toEqual({ isolation: 'serializable' });
    });

    it('does not revert when the subject changed since, outside a review', async () => {
      const opened = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      subjects.set(market.marketId, 'list-paging', { size: 75 });
      expect(
        await useCase(RejectSystemRequest).execute(admin(CHECKER), {
          requestId: opened.id,
          reason: 'No',
        }),
      ).toEqual({
        ok: false,
        error: { code: 'system-requests.changed-since', newerRequestId: null },
      });
      expect(subjects.get(market.marketId, 'list-paging')).toEqual({ size: 75 });
      expect((await requests.find(market, opened.id))?.status).toBe('open');
    });

    it('does not revert a superseded request, and names the newer one', async () => {
      const first = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      const second = await change(MAKER, 'list-paging', { size: 50 }, { size: 100 });
      expect(
        await useCase(RejectSystemRequest).execute(admin(CHECKER), {
          requestId: first.id,
          reason: 'No',
        }),
      ).toEqual({
        ok: false,
        error: { code: 'system-requests.changed-since', newerRequestId: second.id },
      });
      expect(subjects.reverts).toHaveLength(0);
      // A superseded request can still be approved (the change it records stays).
      const view = await useCase(ViewSystemRequest).execute(admin(CHECKER), {
        requestId: first.id,
      });
      expect(view.ok && view.value.actions).toEqual(['open', 'copy-link', 'approve']);
    });

    it('releases the earlier requests when the newer one is reverted (Hassan H1)', async () => {
      // The author changes twice, then withdraws the second change: the first is the latest
      // again and a reviewer can still reject it, which restores the original value.
      const first = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      const second = await change(MAKER, 'list-paging', { size: 50 }, { size: 10 });
      expect(
        await useCase(WithdrawSystemRequest).execute(admin(MAKER), {
          requestId: second.id,
          reason: 'Undo the second step',
        }),
      ).toMatchObject({ ok: true, value: { status: 'reverted', decision: 'withdrawn' } });
      expect(subjects.get(market.marketId, 'list-paging')).toEqual({ size: 50 });
      expect((await requests.find(market, first.id))?.supersededBy).toBeNull();
      const view = await useCase(ViewSystemRequest).execute(admin(CHECKER), {
        requestId: first.id,
      });
      expect(view.ok && view.value.actions).toEqual(['open', 'copy-link', 'approve', 'reject']);
      expect(
        await useCase(RejectSystemRequest).execute(admin(CHECKER), {
          requestId: first.id,
          reason: 'No',
        }),
      ).toMatchObject({ ok: true, value: { status: 'reverted', decision: 'rejected' } });
      expect(subjects.get(market.marketId, 'list-paging')).toEqual({ size: 25 });
    });

    it('shows the values only to the author and the area reviewers (Hassan L2)', async () => {
      const opened = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      const valuesFor = async (who: Id<'Account'>) => {
        const view = await useCase(ViewSystemRequest).execute(admin(who), {
          requestId: opened.id,
        });
        return view.ok ? [view.value.before, view.value.after] : null;
      };
      expect(await valuesFor(MAKER)).toEqual([{ size: 25 }, { size: 50 }]);
      expect(await valuesFor(CHECKER)).toEqual([{ size: 25 }, { size: 50 }]);
      expect(await valuesFor(OUTSIDER)).toEqual([null, null]);
      const listed = await useCase(ListSystemRequests).execute(admin(OUTSIDER), {});
      expect(listed.ok && listed.value.rows.map((row) => row.after)).toEqual([null]);
    });

    it('answers subject-gone when the subject no longer exists', async () => {
      const opened = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      subjects.values.clear();
      expect(
        await useCase(RejectSystemRequest).execute(admin(CHECKER), {
          requestId: opened.id,
          reason: 'No',
        }),
      ).toEqual({ ok: false, error: { code: 'system-requests.subject-gone' } });
    });

    it('answers revert-not-permitted when the owning module refuses the decider, and keeps the request open', async () => {
      const opened = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      subjects.refused.add('list-paging');
      expect(
        await useCase(RejectSystemRequest).execute(admin(CHECKER), {
          requestId: opened.id,
          reason: 'No',
        }),
      ).toEqual({ ok: false, error: { code: 'system-requests.revert-not-permitted' } });
      const view = await useCase(ViewSystemRequest).execute(admin(CHECKER), {
        requestId: opened.id,
      });
      expect(view.ok && view.value.status).toBe('open');
    });

    it('approves a change whose subject is gone: approving keeps the change and asks no reverter', async () => {
      const opened = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      subjects.values.clear();
      expect(
        await useCase(ApproveSystemRequest).execute(admin(CHECKER), { requestId: opened.id }),
      ).toMatchObject({ ok: true, value: { status: 'approved', decision: 'approved' } });
      expect(subjects.reverts).toEqual([]);
    });

    it("runs the owning module's pre-unit check: a refusal writes nothing and keeps the request open", async () => {
      const opened = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      subjects.checkRefused.add('list-paging');
      const refused = { ok: false, error: { code: 'system-requests.revert-not-permitted' } };
      expect(
        await useCase(RejectSystemRequest).execute(admin(CHECKER), {
          requestId: opened.id,
          reason: 'No',
        }),
      ).toEqual(refused);
      expect(
        await useCase(WithdrawSystemRequest).execute(admin(MAKER), {
          requestId: opened.id,
          reason: 'No',
        }),
      ).toEqual(refused);
      expect(subjects.checks).toEqual([
        expect.objectContaining({ requestId: opened.id, subjectRef: 'list-paging' }),
        expect.objectContaining({ requestId: opened.id, subjectRef: 'list-paging' }),
      ]);
      expect(subjects.checks[0]).toMatchObject({ before: { size: 25 }, after: { size: 50 } });
      expect(subjects.reverts).toEqual([]);
      const view = await useCase(ViewSystemRequest).execute(admin(CHECKER), {
        requestId: opened.id,
      });
      expect(view.ok && view.value.status).toBe('open');

      subjects.checkRefused.clear();
      const rejected = await useCase(RejectSystemRequest).execute(admin(CHECKER), {
        requestId: opened.id,
        reason: 'No',
      });
      expect(rejected.ok && rejected.value.status).toBe('reverted');
    });

    it('fails closed when the pre-unit check throws: not-permitted, nothing written, still open', async () => {
      const opened = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      subjects.checkThrows.add('list-paging');
      const refused = { ok: false, error: { code: 'system-requests.revert-not-permitted' } };
      expect(
        await useCase(RejectSystemRequest).execute(admin(CHECKER), {
          requestId: opened.id,
          reason: 'No',
        }),
      ).toEqual(refused);
      expect(
        await useCase(WithdrawSystemRequest).execute(admin(MAKER), {
          requestId: opened.id,
          reason: 'No',
        }),
      ).toEqual(refused);
      expect(subjects.checks).toHaveLength(2);
      expect(subjects.reverts).toEqual([]);
      expect(subjects.get(market.marketId, 'list-paging')).toEqual({ size: 50 });
      const view = await useCase(ViewSystemRequest).execute(admin(CHECKER), {
        requestId: opened.id,
      });
      expect(view.ok && view.value.status).toBe('open');
    });

    it('does not run the check for a withdraw by someone who is not the author (not-author)', async () => {
      const opened = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      subjects.checkRefused.add('list-paging');
      expect(
        await useCase(WithdrawSystemRequest).execute(admin(CHECKER), {
          requestId: opened.id,
          reason: 'No',
        }),
      ).toEqual({ ok: false, error: { code: 'system-requests.not-author' } });
      expect(subjects.checks).toEqual([]);
    });

    it('reverts as before for a reverter without a check', async () => {
      (subjects as { check?: unknown }).check = undefined;
      const opened = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      const done = await useCase(RejectSystemRequest).execute(admin(CHECKER), {
        requestId: opened.id,
        reason: 'No',
      });
      expect(done.ok).toBe(true);
      expect(subjects.checks).toEqual([]);
    });

    it('lets only the author withdraw, which restores the value before', async () => {
      const opened = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      expect(
        await useCase(WithdrawSystemRequest).execute(admin(CHECKER), {
          requestId: opened.id,
          reason: 'x',
        }),
      ).toEqual({ ok: false, error: { code: 'system-requests.not-author' } });
      const withdrawn = await useCase(WithdrawSystemRequest).execute(admin(MAKER), {
        requestId: opened.id,
        reason: 'Wrong Market',
      });
      expect(withdrawn).toMatchObject({
        ok: true,
        value: { status: 'reverted', decision: 'withdrawn', decidedBy: MAKER },
      });
      expect(subjects.get(market.marketId, 'list-paging')).toEqual({ size: 25 });
    });

    it('does not let an author withdraw a value that only stays because they cancelled another', async () => {
      const opened = await change(
        ...([MAKER, 'list-paging', { size: 25 }, { size: 50 }, { kept: true }] as const),
      );
      const view = await useCase(ViewSystemRequest).execute(admin(MAKER), { requestId: opened.id });
      expect(view.ok && view.value.actions).toEqual(['open', 'copy-link']);
      const input = { requestId: opened.id, reason: 'Back to 25' };
      expect(await useCase(WithdrawSystemRequest).execute(admin(MAKER), input)).toEqual({
        ok: false,
        error: { code: 'system-requests.revert-not-permitted' },
      });
      expect(subjects.get(market.marketId, 'list-paging')).toEqual({ size: 50 });
      expect(await requests.find(market, opened.id)).toMatchObject({ status: 'open' });
      // Another admin of the area may still restore the value before.
      expect(await useCase(RejectSystemRequest).execute(admin(CHECKER), input)).toMatchObject({
        ok: true,
        value: { decision: 'rejected' },
      });
      // The owning module hears that it is such a value, in its own terms.
      const [asked] = subjects.reverts.slice(-1);
      expect(asked).toMatchObject({ kept: true, after: { size: 50 } });
      expect(asked!.after).not.toHaveProperty('keptValue');
      await expect(
        change(MAKER, 'list-paging', { size: 25 }, { size: 50, keptValue: true }),
      ).rejects.toThrow('reserved');
    });

    it('finds no request of another Market', async () => {
      const opened = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      expect(
        await useCase(ApproveSystemRequest).execute(admin(CHECKER, other), {
          requestId: opened.id,
        }),
      ).toEqual({ ok: false, error: { code: 'system-requests.not-found' } });
      expect(
        await useCase(ViewSystemRequest).execute(admin(CHECKER, other), { requestId: opened.id }),
      ).toEqual({ ok: false, error: { code: 'system-requests.not-found' } });
    });
  });

  describe('actions that wait for approval (approval mode)', () => {
    it('files a proposal and applies nothing; one waits per subject', async () => {
      const filed = await propose(MAKER, 'spices-2');
      expect(applier.get(market.marketId, 'spices-2')).toEqual({
        name: 'Category spices-2',
        version: 3,
      });
      expect(applier.applied).toEqual([]);
      const stored = await requests.find(market, filed.id);
      expect(stored).toMatchObject({
        mode: 'approval',
        status: 'open',
        after: { action: 'delete' },
      });
      expect(
        requests.lines.filter((line) => line.requestId === filed.id).map((l) => l.kind),
      ).toEqual(['proposed']);
      expect(
        await recorder.proposeChange(admin(CHECKER), {
          area: 'catalogue',
          subjectKind: 'catalog.category',
          subjectRef: 'spices-2',
          before: { name: 'Category spices-2', version: 3 },
          after: { action: 'merge', intoId: 'spices' },
          note: 'Merge instead',
        }),
      ).toEqual({
        ok: false,
        error: { code: 'system-requests.already-pending', pendingNumber: filed.number },
      });
      const view = await useCase(ViewSystemRequest).execute(admin(CHECKER), {
        requestId: filed.id,
      });
      expect(view.ok && view.value.mode).toBe('approval');
      expect(view.ok && view.value.actions).toEqual(['open', 'copy-link', 'approve', 'reject']);
    });

    it('applies the action when another reviewer approves, after the module check', async () => {
      const filed = await propose(MAKER, 'spices-2');
      const approved = await useCase(ApproveSystemRequest).execute(admin(CHECKER), {
        requestId: filed.id,
      });
      expect(approved).toMatchObject({
        ok: true,
        value: { status: 'approved', decision: 'approved' },
      });
      expect(applier.checks).toHaveLength(1);
      expect(applier.applied).toEqual([
        expect.objectContaining({
          requestId: filed.id,
          subjectRef: 'spices-2',
          after: { action: 'delete' },
        }),
      ]);
      expect(applier.get(market.marketId, 'spices-2')).toBeUndefined();
      expect(audit.rows.map((row) => row.action)).toContain('system-requests.request.approved');
    });

    it('leaves the request open and applies nothing when the check or the module refuses', async () => {
      const refused = { ok: false, error: { code: 'system-requests.revert-not-permitted' } };
      const first = await propose(MAKER, 'a');
      applier.checkRefused.add('a');
      expect(
        await useCase(ApproveSystemRequest).execute(admin(CHECKER), { requestId: first.id }),
      ).toEqual(refused);
      expect(applier.applied).toEqual([]);

      const second = await propose(MAKER, 'b');
      applier.refused.add('b');
      expect(
        await useCase(ApproveSystemRequest).execute(admin(CHECKER), { requestId: second.id }),
      ).toEqual(refused);

      const third = await propose(MAKER, 'c');
      applier.set(market.marketId, 'c', { name: 'Renamed since', version: 4 });
      expect(
        await useCase(ApproveSystemRequest).execute(admin(CHECKER), { requestId: third.id }),
      ).toMatchObject({ ok: false, error: { code: 'system-requests.changed-since' } });

      for (const filed of [first, second, third]) {
        expect((await requests.find(market, filed.id))?.status).toBe('open');
      }
      expect(applier.applied).toEqual([]);
    });

    it('checks the registered permission itself, whatever the module check answers', async () => {
      // The fake's check answers ok for anyone: a reviewer without the action's key is still
      // refused, before the module is asked (Hassan M1).
      const filed = await propose(MAKER, 'a');
      const refused = { ok: false, error: { code: 'system-requests.revert-not-permitted' } };
      expect(
        await useCase(ApproveSystemRequest).execute(admin(REVIEWER_ONLY), { requestId: filed.id }),
      ).toEqual(refused);
      expect(applier.checks).toEqual([]);
      expect(applier.applied).toEqual([]);

      // A key taken away while the module check runs is caught by the last look before the unit
      // (Hassan L2): the action's permission, and the area's review key.
      applier.onCheck = () => revoked.add(`${CHECKER}:${DELETE_KEY}`);
      expect(
        await useCase(ApproveSystemRequest).execute(admin(CHECKER), { requestId: filed.id }),
      ).toEqual(refused);
      revoked.clear();
      applier.onCheck = () => revoked.add(`${CHECKER}:${SYSTEM_REQUESTS_CATALOGUE_REVIEW.key}`);
      expect(
        await useCase(ApproveSystemRequest).execute(admin(CHECKER), { requestId: filed.id }),
      ).toEqual({ ok: false, error: { code: 'system-requests.not-reviewer' } });
      expect(applier.applied).toEqual([]);
      expect((await requests.find(market, filed.id))?.status).toBe('open');

      revoked.clear();
      applier.onCheck = undefined;
      expect(
        await useCase(ApproveSystemRequest).execute(admin(CHECKER), { requestId: filed.id }),
      ).toMatchObject({ ok: true, value: { status: 'approved' } });
    });

    it('lets a proposal whose kind is no longer registered be rejected or withdrawn', async () => {
      const rejected = await propose(MAKER, 'a');
      const withdrawn = await propose(MAKER, 'b');
      const empty = new ReverterRegistry();
      empty.seal();
      deps = { ...deps, reverters: empty };
      expect(
        await useCase(ApproveSystemRequest).execute(admin(CHECKER), { requestId: rejected.id }),
      ).toEqual({ ok: false, error: { code: 'system-requests.revert-unavailable' } });
      expect(
        await useCase(RejectSystemRequest).execute(admin(CHECKER), {
          requestId: rejected.id,
          reason: 'Kind retired',
        }),
      ).toMatchObject({ ok: true, value: { status: 'reverted', decision: 'rejected' } });
      expect(
        await useCase(WithdrawSystemRequest).execute(admin(MAKER), {
          requestId: withdrawn.id,
          reason: 'Kind retired',
        }),
      ).toMatchObject({ ok: true, value: { status: 'reverted', decision: 'withdrawn' } });
      expect(applier.applied).toEqual([]);
    });

    it('changes nothing on a reject or a withdraw, and asks the module nothing', async () => {
      const rejected = await propose(MAKER, 'a');
      const withdrawn = await propose(MAKER, 'b');
      expect(
        await useCase(RejectSystemRequest).execute(admin(CHECKER), {
          requestId: rejected.id,
          reason: 'Still in use',
        }),
      ).toMatchObject({ ok: true, value: { status: 'reverted', decision: 'rejected' } });
      expect(
        await useCase(WithdrawSystemRequest).execute(admin(MAKER), {
          requestId: withdrawn.id,
          reason: 'Wrong one',
        }),
      ).toMatchObject({ ok: true, value: { status: 'reverted', decision: 'withdrawn' } });
      expect(applier.checks).toEqual([]);
      expect(applier.applied).toEqual([]);
      expect(applier.get(market.marketId, 'a')).toBeDefined();
      expect(applier.get(market.marketId, 'b')).toBeDefined();
      // Decided, the subject may be proposed again.
      await expect(propose(MAKER, 'a')).resolves.toMatchObject({
        number: expect.any(Number) as number,
      });
    });

    it('keeps maker-checker: never the author, never a change about the reviewer', async () => {
      const filed = await propose(MAKER, 'a');
      expect(
        await useCase(ApproveSystemRequest).execute(admin(MAKER), { requestId: filed.id }),
      ).toEqual({ ok: false, error: { code: 'system-requests.own-request' } });
      applier.interested.add(`${CHECKER}:a`);
      expect(
        await useCase(ApproveSystemRequest).execute(admin(CHECKER), { requestId: filed.id }),
      ).toEqual({ ok: false, error: { code: 'system-requests.own-subject' } });
      expect(applier.applied).toEqual([]);
    });

    it('spends a step-up proof to apply a high-risk proposal', async () => {
      const filed = await propose(MAKER, 'a', { risk: 'high' });
      expect(
        await useCase(ApproveSystemRequest).execute(admin(CHECKER), { requestId: filed.id }),
      ).toMatchObject({ ok: false, error: { code: 'second-factor.required' } });
      expect(applier.applied).toEqual([]);
      stepUp.grant(CHECKER, SYSTEM_REQUESTS_DECIDE_HIGH_STEP_UP);
      expect(
        await useCase(ApproveSystemRequest).execute(admin(CHECKER), { requestId: filed.id }),
      ).toMatchObject({ ok: true, value: { status: 'approved' } });
      expect(applier.applied).toHaveLength(1);
    });

    it('is neither superseded nor superseding: a later change of the subject keeps it decidable', async () => {
      const filed = await propose(MAKER, 'list-paging');
      const later = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      expect((await requests.find(market, filed.id))?.supersededBy).toBeNull();
      expect((await requests.find(market, later.id))?.supersededBy).toBeNull();
    });

    it('is never approved in bulk', async () => {
      policy.areaRows.set(`${market.marketId}:marketplace`, {
        area: 'marketplace',
        enabled: true,
        risk: 'low',
        version: 1,
        updatedAt: START,
        updatedBy: CHECKER,
      });
      const filed = await propose(MAKER, 'listing-1', {
        area: 'marketplace',
        subjectKind: 'catalog.listing',
      });
      const result = await useCase(ApproveSystemRequests).execute(admin(CHECKER), {
        requestIds: [filed.id],
      });
      expect(result).toEqual({
        ok: true,
        value: [{ requestId: filed.id, outcome: 'system-requests.one-by-one' }],
      });
      expect(await useCase(ApproveMatchingSystemRequests).execute(admin(CHECKER), {})).toEqual({
        ok: true,
        value: { approved: [], failed: [], remaining: 0 },
      });
      expect(applier.applied).toEqual([]);
    });

    it('opens nothing where the area is not reviewed, and refuses the wrong recorder call', async () => {
      policy.areaRows.set(`${market.marketId}:catalogue`, {
        area: 'catalogue',
        enabled: false,
        risk: 'medium',
        version: 1,
        updatedAt: START,
        updatedBy: CHECKER,
      });
      const off = await recorder.proposeChange(admin(MAKER), {
        area: 'catalogue',
        subjectKind: 'catalog.category',
        subjectRef: 'a',
        before: { v: 1 },
        after: { action: 'delete' },
        note: undefined,
      });
      expect(off).toEqual({ ok: true, value: null });
      await expect(
        recorder.openReview(admin(MAKER), {
          area: 'catalogue',
          subjectKind: 'catalog.category',
          subjectRef: 'a',
          before: { v: 1 },
          after: { v: 2 },
          note: 'x',
        }),
      ).rejects.toThrow(TypeError);
      await expect(
        recorder.proposeChange(admin(MAKER), {
          area: 'catalogue',
          subjectKind: SETTING,
          subjectRef: 'a',
          before: { v: 1 },
          after: { action: 'delete' },
          note: 'x',
        }),
      ).rejects.toThrow(TypeError);
    });
  });

  describe('bulk approve', () => {
    beforeEach(() => {
      policy.areaRows.set(`${market.marketId}:marketplace`, {
        area: 'marketplace',
        enabled: true,
        risk: 'low',
        version: 1,
        updatedAt: START,
        updatedBy: CHECKER,
      });
    });

    it('approves low-risk requests only, one by one, and reports each outcome', async () => {
      const low = await change(MAKER, 'a', { v: 1 }, { v: 2 }, { area: 'marketplace' });
      const medium = await change(MAKER, 'b', { v: 1 }, { v: 2 });
      const own = await change(CHECKER, 'c', { v: 1 }, { v: 2 }, { area: 'marketplace' });
      const result = await useCase(ApproveSystemRequests).execute(admin(CHECKER), {
        requestIds: [low.id, medium.id, own.id],
      });
      expect(result).toEqual({
        ok: true,
        value: [
          { requestId: low.id, outcome: 'approved' },
          { requestId: medium.id, outcome: 'system-requests.not-low-risk' },
          { requestId: own.id, outcome: 'system-requests.own-request' },
        ],
      });
    });

    describe('select all matching (rule 14)', () => {
      const matching = (who: Id<'Account'> | CallContext, input: Record<string, unknown> = {}) =>
        useCase(ApproveMatchingSystemRequests).execute(
          typeof who === 'string' ? admin(who) : who,
          input,
        );

      it('reports own-subject for a matching request about the reviewer and approves the others', async () => {
        const mine = await change(MAKER, 'a', { v: 1 }, { v: 2 }, { area: 'marketplace' });
        const theirs = await change(MAKER, 'b', { v: 1 }, { v: 2 }, { area: 'marketplace' });
        subjects.interested.add(`${CHECKER}:a`);
        expect(await matching(CHECKER, { view: 'all-open' })).toEqual({
          ok: true,
          value: {
            approved: [{ id: theirs.id, number: theirs.number }],
            failed: [{ id: mine.id, code: 'system-requests.own-subject' }],
            // The count is a query and cannot ask the owning module, so it still counts the
            // request about the reviewer; the next call approves nothing, and the panel stops.
            remaining: 1,
          },
        });
        expect(await matching(CHECKER, { view: 'all-open' })).toEqual({
          ok: true,
          value: {
            approved: [],
            failed: [{ id: mine.id, code: 'system-requests.own-subject' }],
            remaining: 1,
          },
        });
        expect((await requests.find(market, mine.id))?.status).toBe('open');
        expect(subjects.reverts).toEqual([]);
      });

      it('approves the low-risk requests the caller may decide among those that match', async () => {
        const first = await change(MAKER, 'a', { v: 1 }, { v: 2 }, { area: 'marketplace' });
        const second = await change(MAKER, 'b', { v: 1 }, { v: 2 }, { area: 'marketplace' });
        const medium = await change(MAKER, 'c', { v: 1 }, { v: 2 });
        const own = await change(CHECKER, 'd', { v: 1 }, { v: 2 }, { area: 'marketplace' });
        expect(await matching(CHECKER, { view: 'all-open' })).toEqual({
          ok: true,
          value: {
            approved: [
              { id: first.id, number: first.number },
              { id: second.id, number: second.number },
            ],
            failed: [],
            remaining: 0,
          },
        });
        expect((await requests.find(market, medium.id))?.status).toBe('open');
        expect((await requests.find(market, own.id))?.status).toBe('open');
        expect(
          audit.rows.filter((row) => row.action === 'system-requests.request.approved'),
        ).toHaveLength(2);
        expect(stepUp.spent).toEqual([]);
      });

      it('takes the same search, filters and view as the list', async () => {
        await change(MAKER, 'list-paging', { v: 1 }, { v: 2 }, { area: 'marketplace' });
        const cart = await change(MAKER, 'cart-mode', { v: 1 }, { v: 2 }, { area: 'marketplace' });
        const bySearch = await matching(CHECKER, { view: 'needs-my-review', q: 'cart' });
        expect(bySearch.ok && bySearch.value.approved.map((row) => row.id)).toEqual([cart.id]);
        // A view of decided requests approves nothing.
        const decidedView = await matching(CHECKER, { view: 'approved' });
        expect(decidedView).toEqual({
          ok: true,
          value: { approved: [], failed: [], remaining: 0 },
        });
        // A filter for medium risk only leaves nothing low to approve.
        const mediumOnly = await matching(CHECKER, { view: 'all', risk: 'medium' });
        expect(mediumOnly).toEqual({ ok: true, value: { approved: [], failed: [], remaining: 0 } });
        const rest = await matching(CHECKER, { view: 'all' });
        expect(rest.ok && rest.value.approved).toHaveLength(1);
      });

      it('approves at most 100 per call and says how many remain, so the panel repeats', async () => {
        for (let n = 0; n < 103; n += 1) {
          await change(MAKER, `s${n}`, { v: n }, { v: n + 1 }, { area: 'marketplace' });
        }
        const first = await matching(CHECKER);
        expect(first.ok && first.value.approved).toHaveLength(100);
        expect(first.ok && first.value.approved[0]?.number).toBe(1);
        expect(first.ok && first.value.remaining).toBe(3);
        const second = await matching(CHECKER);
        expect(second.ok && second.value.approved.map((row) => row.number)).toEqual([
          101, 102, 103,
        ]);
        expect(second.ok && second.value.remaining).toBe(0);
      });

      it('answers the approvals with remaining null when the count fails after they committed', async () => {
        const first = await change(MAKER, 'a', { v: 1 }, { v: 2 }, { area: 'marketplace' });
        jest.spyOn(requests, 'count').mockRejectedValueOnce(new Error('down'));
        expect(await matching(CHECKER)).toEqual({
          ok: true,
          value: {
            approved: [{ id: first.id, number: first.number }],
            failed: [],
            remaining: null,
          },
        });
        expect((await requests.find(market, first.id))?.status).toBe('approved');
      });

      it('never approves a money request (always high) beside low ones, even where money is set low', async () => {
        policy.areaRows.set(`${market.marketId}:money`, {
          area: 'money',
          enabled: true,
          risk: 'low',
          version: 1,
          updatedAt: START,
          updatedBy: CHECKER,
        });
        const low = await change(MAKER, 'a', { v: 1 }, { v: 2 }, { area: 'marketplace' });
        const money = await change(
          MAKER,
          'rate',
          { rateBps: 1000 },
          { rateBps: 1200 },
          {
            area: 'money',
            risk: 'high',
          },
        );
        expect(money.risk).toBe('high');
        expect(await matching(CHECKER, { view: 'all' })).toEqual({
          ok: true,
          value: { approved: [{ id: low.id, number: low.number }], failed: [], remaining: 0 },
        });
        expect((await requests.find(market, money.id))?.status).toBe('open');
        expect(stepUp.spent).toEqual([]);
      });

      it("leaves another Market's requests untouched and out of remaining", async () => {
        policy.areaRows.set(`${other.marketId}:marketplace`, {
          area: 'marketplace',
          enabled: true,
          risk: 'low',
          version: 1,
          updatedAt: START,
          updatedBy: CHECKER,
        });
        subjects.set(other.marketId, 'canary', { v: 2 });
        const canary = await recorder.openReview(admin(MAKER, other), {
          area: 'marketplace',
          subjectKind: KIND_OF.marketplace,
          subjectRef: 'canary',
          before: { v: 1 },
          after: { v: 2 },
          note: 'Canary in the other Market',
        });
        if (!canary.ok || canary.value === null) throw new Error('expected a canary request');
        const mine = await change(MAKER, 'a', { v: 1 }, { v: 2 }, { area: 'marketplace' });
        expect(await matching(CHECKER, { view: 'all' })).toEqual({
          ok: true,
          value: { approved: [{ id: mine.id, number: mine.number }], failed: [], remaining: 0 },
        });
        expect((await requests.find(other, canary.value.id))?.status).toBe('open');
        expect(
          audit.rows.filter(
            (row) => row.action === 'system-requests.request.approved' && row.market !== code,
          ),
        ).toEqual([]);
      });

      it('approves nothing in an area the caller does not review', async () => {
        await change(MAKER, 'a', { v: 1 }, { v: 2 }, { area: 'marketplace' });
        expect(await matching(OUTSIDER)).toEqual({
          ok: true,
          value: { approved: [], failed: [], remaining: 0 },
        });
      });

      it('reports a request decided in between as failed, and goes on', async () => {
        const first = await change(MAKER, 'a', { v: 1 }, { v: 2 }, { area: 'marketplace' });
        const second = await change(MAKER, 'b', { v: 1 }, { v: 2 }, { area: 'marketplace' });
        const stored = await requests.find(market, first.id);
        jest
          .spyOn(requests, 'findForUpdate')
          .mockResolvedValueOnce({ ...stored!, status: 'approved' });
        expect(await matching(CHECKER)).toEqual({
          ok: true,
          value: {
            approved: [{ id: second.id, number: second.number }],
            failed: [{ id: first.id, code: 'system-requests.decided' }],
            remaining: 1,
          },
        });
      });

      it('refuses a malformed filter, an acting-as session and a caller without the queue key', async () => {
        await change(MAKER, 'a', { v: 1 }, { v: 2 }, { area: 'marketplace' });
        expect(await matching(CHECKER, { view: 'everything', risk: 'extreme' })).toMatchObject({
          ok: false,
          error: { code: 'validation.failed' },
        });
        expect(await matching(actingAs(CHECKER))).toEqual({
          ok: false,
          error: { code: 'access.denied' },
        });
        expect(await matching(STRANGER)).toMatchObject({
          ok: false,
          error: { code: 'access.denied' },
        });
        expect(requests.rows.every((row) => row.status === 'open')).toBe(true);
      });
    });

    it('reports own-subject for a request about the reviewer, and approves the others', async () => {
      const mine = await change(MAKER, 'a', { v: 1 }, { v: 2 }, { area: 'marketplace' });
      const theirs = await change(MAKER, 'b', { v: 1 }, { v: 2 }, { area: 'marketplace' });
      subjects.interested.add(`${CHECKER}:a`);
      expect(
        await useCase(ApproveSystemRequests).execute(admin(CHECKER), {
          requestIds: [mine.id, theirs.id],
        }),
      ).toEqual({
        ok: true,
        value: [
          { requestId: mine.id, outcome: 'system-requests.own-subject' },
          { requestId: theirs.id, outcome: 'approved' },
        ],
      });
    });

    it('refuses an empty, oversized or duplicated list', async () => {
      const approve = (requestIds: unknown) =>
        useCase(ApproveSystemRequests).execute(admin(CHECKER), { requestIds });
      expect(await approve([])).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      expect(await approve(Array.from({ length: 101 }, (_, n) => id(0x1000 + n)))).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect(await approve([id(1), id(1)])).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'requestIds', code: 'duplicate' }] },
      });
      expect(await approve(['not-an-id'])).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
    });
  });

  describe('the export (super list, rule 14)', () => {
    const exportDeps = (): SystemRequestsExportDependencies => ({
      ...deps,
      sheetWriter: new ExceljsSheetWriter(),
      zone: { zoneOf: (ctx) => markets.get(ctx.marketId).timezone },
    });
    const exportAs = (who: Id<'Account'>, input: unknown, ctx: CallContext = admin(who)) =>
      new ExportSystemRequests(gate, exportDeps()).execute(ctx, input);
    const text = async (file: ExportFile): Promise<string> => {
      let out = '';
      for await (const chunk of file.chunks) out += typeof chunk === 'string' ? chunk : '';
      return out;
    };
    const lines = async (who: Id<'Account'>, input: Record<string, unknown>) => {
      const result = await exportAs(who, input);
      if (!result.ok) throw new Error(`export failed: ${result.error.code}`);
      return (await text(result.value))
        .replace(/^\uFEFF/, '')
        .split('\r\n')
        .filter((line) => line !== '');
    };

    it('writes the rows of the view with the fixed and the chosen columns, never the values', async () => {
      subjects.labels.set(`${market.marketId}:list-paging`, 'List paging');
      const first = await change(MAKER, 'list-paging', { size: 25 }, { size: 50 });
      clock.advance(Temporal.Duration.from({ minutes: 5 }));
      await useCase(ApproveSystemRequest).execute(admin(CHECKER), { requestId: first.id });
      await change(CHECKER, 'cart-mode', { mode: 'multi' }, { mode: 'single' });
      // Another Market's request never reaches this Market's file.
      await recorder.openReview(admin(MAKER, other), {
        area: 'catalogue',
        subjectKind: SETTING,
        subjectRef: 'elsewhere',
        before: { v: 1 },
        after: { v: 2 },
        note: 'Other Market',
      });

      const result = await exportAs(CHECKER, {
        view: 'all',
        sort: 'number',
        direction: 'asc',
        columns: 'subject,requestedBy,decidedBy,decided,comments',
        zone: 'UTC',
      });
      if (!result.ok) throw new Error('export failed');
      expect(result.value.filename).toBe('system-requests-2026-11-15.csv');
      expect(result.value.contentType).toBe('text/csv; charset=utf-8');
      const rows = (await text(result.value)).replace(/^\uFEFF/, '').split('\r\n');
      expect(rows[0]).toBe(
        'Request,Note,Area,Risk,Status,Subject type,Subject,Subject ID,Requested by,' +
          'Requested by ID,Decided by,Decided by ID,Decided,Decision,Comments',
      );
      expect(rows[1]).toBe(
        `SR-1,Raise the limit for the launch week,Catalogue,Medium,Approved,${SETTING},` +
          `List paging,list-paging,Maryam K.,${MAKER},Ali R.,${CHECKER},` +
          '2026-11-15T01:05:00+00:00,Approved,0',
      );
      expect(rows[2]).toMatch(/^SR-2,.*,Open,.*,cart-mode,Ali R\.,/);
      expect(rows.filter((line) => line !== '')).toHaveLength(3);
      const whole = rows.join('\n');
      // The values before and after stay on the request page.
      expect(whole).not.toMatch(/multi|single|"size"/);
      expect(whole).not.toContain('elsewhere');
    });

    it('writes times in the zone asked for, or in the Market zone, with the overdue flag', async () => {
      await change(MAKER, 'a', { v: 1 }, { v: 2 });
      clock.advance(Temporal.Duration.from({ hours: 8 * 24 }));
      const zoned = await lines(CHECKER, {
        view: 'all',
        columns: 'applied,due',
        zone: 'Asia/Tokyo',
      });
      expect(zoned[0]).toBe('Request,Note,Area,Risk,Status,Applied,Review due,Overdue');
      expect(zoned[1]).toMatch(/,2026-11-15T10:00:00\+09:00,2026-11-22T10:00:00\+09:00,Yes$/);
      const marketZone = markets.get(market.marketId).timezone;
      const expected = START.toZonedDateTimeISO(marketZone).toString({
        timeZoneName: 'never',
        smallestUnit: 'second',
      });
      const inMarket = await lines(CHECKER, { view: 'all', columns: 'applied' });
      expect(inMarket[1]).toBe(
        `SR-1,Raise the limit for the launch week,Catalogue,Medium,Open,${expected}`,
      );
    });

    it('applies the view as the list does: Needs my review leaves out own requests and other areas', async () => {
      await change(MAKER, 'a', { v: 1 }, { v: 2 });
      await change(CHECKER, 'b', { v: 1 }, { v: 2 });
      await change(MAKER, 'c', { v: 1 }, { v: 2 }, { area: 'people' });
      const forMaker = await lines(MAKER, { view: 'needs-my-review' });
      // The maker reviews catalogue only: the checker's catalogue request is the one row.
      expect(forMaker.slice(1).map((line) => line.split(',')[0])).toEqual(['SR-2']);
      const forOutsider = await lines(OUTSIDER, { view: 'needs-my-review' });
      expect(forOutsider).toHaveLength(1);
      const filtered = await lines(CHECKER, { view: 'all', risk: 'high', q: 'launch' });
      expect(filtered.slice(1).map((line) => line.split(',')[0])).toEqual(['SR-3']);
      const list = await useCase(ListSystemRequests).execute(admin(CHECKER), {
        view: 'all',
        risk: 'high',
        q: 'launch',
      });
      expect(list.ok && list.value.rows.map((row) => row.number)).toEqual([3]);
    });

    it('writes the chosen rows in the order given, and refuses an id of another Market', async () => {
      const a = await change(MAKER, 'a', { v: 1 }, { v: 2 });
      const b = await change(MAKER, 'b', { v: 1 }, { v: 2 });
      const chosen = await lines(CHECKER, { ids: `${b.id},${a.id}` });
      expect(chosen.slice(1).map((line) => line.split(',')[0])).toEqual(['SR-2', 'SR-1']);
      const elsewhere = await recorder.openReview(admin(MAKER, other), {
        area: 'catalogue',
        subjectKind: SETTING,
        subjectRef: 'x',
        before: { v: 1 },
        after: { v: 2 },
        note: 'Other Market',
      });
      if (!elsewhere.ok || elsewhere.value === null) throw new Error('expected a request');
      expect(await exportAs(CHECKER, { ids: `${a.id},${elsewhere.value.id}` })).toEqual({
        ok: false,
        error: { code: 'system-requests.not-found' },
      });
      expect(await exportAs(CHECKER, { ids: `${a.id},${a.id}` })).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'ids', code: 'duplicate' }] },
      });
      const many = Array.from({ length: 101 }, (_, n) => id<'SystemRequest'>(0x9000 + n)).join(',');
      expect(await exportAs(CHECKER, { ids: many })).toEqual({
        ok: false,
        error: { code: 'batch.too-large', max: 100 },
      });
    });

    it('refuses more than 10,000 matching rows with the total', async () => {
      await change(MAKER, 'a', { v: 1 }, { v: 2 });
      const big = Object.create(requests) as InMemoryRequests;
      big.count = (_market, _filter, cap) => Promise.resolve(Math.min(12_345, cap));
      const result = await new ExportSystemRequests(gate, {
        ...exportDeps(),
        requests: big,
      }).execute(admin(CHECKER), { view: 'all' });
      expect(result).toEqual({
        ok: false,
        error: { code: 'batch.too-large', max: 10_000, total: 12_345 },
      });
    });

    it('counts the total of a refused export only up to 100,000', async () => {
      await change(MAKER, 'a', { v: 1 }, { v: 2 });
      const caps: number[] = [];
      const huge = Object.create(requests) as InMemoryRequests;
      huge.count = (_market, _filter, cap) => {
        caps.push(cap);
        return Promise.resolve(Math.min(2_500_000, cap));
      };
      const result = await new ExportSystemRequests(gate, {
        ...exportDeps(),
        requests: huge,
      }).execute(admin(CHECKER), { view: 'all' });
      expect(result).toEqual({
        ok: false,
        error: { code: 'batch.too-large', max: 10_000, total: EXPORT_TOTAL_CAP },
      });
      expect(EXPORT_TOTAL_CAP).toBe(100_000);
      expect(caps).toEqual([10_001, 100_000]);
    });

    it('refuses unknown keys, bad values, a caller without the view key and an acting-as session', async () => {
      const refused = async (input: Record<string, unknown>) => {
        const result = await exportAs(CHECKER, input);
        return result.ok ? null : result.error;
      };
      expect(await refused({ page: '1' })).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'page', code: 'unknown' }],
      });
      expect(await refused({ format: 'pdf' })).toMatchObject({ code: 'validation.failed' });
      expect(await refused({ columns: 'before' })).toMatchObject({ code: 'validation.failed' });
      expect(await refused({ zone: 'Mars/Base' })).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'zone', code: 'value' }],
      });
      expect(await refused({ view: 'nope' })).toMatchObject({ code: 'validation.failed' });
      expect((await exportAs(STRANGER, {})).ok).toBe(false);
      expect(await exportAs(MAKER, {}, actingAs(MAKER))).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
    });

    it('writes an XLSX workbook with every cell as text', async () => {
      await change(MAKER, 'a', { v: 1 }, { v: 2 });
      const result = await exportAs(CHECKER, { view: 'all', format: 'xlsx', columns: 'comments' });
      if (!result.ok) throw new Error('export failed');
      expect(result.value.filename).toBe('system-requests-2026-11-15.xlsx');
      const chunks: Uint8Array[] = [];
      for await (const chunk of result.value.chunks) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      }
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(Buffer.concat(chunks) as unknown as ArrayBuffer);
      const sheet = book.getWorksheet('System requests');
      expect(sheet?.getRow(1).getCell(1).value).toBe('Request');
      expect(sheet?.getRow(2).getCell(1).value).toBe('SR-1');
      expect(sheet?.getRow(2).getCell(6).value).toBe('0');
    });
  });

  describe('the list (super list)', () => {
    const list = (who: Id<'Account'>, input: Record<string, unknown> = {}) =>
      useCase(ListSystemRequests).execute(admin(who), input);

    it('counts every view and lists the default view (all open)', async () => {
      const mine = await change(MAKER, 'a', { v: 1 }, { v: 2 });
      await change(CHECKER, 'b', { v: 1 }, { v: 2 });
      const decided = await change(MAKER, 'c', { v: 1 }, { v: 2 });
      await useCase(ApproveSystemRequest).execute(admin(CHECKER), { requestId: decided.id });

      const forChecker = await list(CHECKER);
      if (!forChecker.ok) throw new Error('list failed');
      expect(forChecker.value.counts).toEqual({
        'needs-my-review': 1,
        'all-open': 2,
        mine: 1,
        approved: 1,
        reverted: 0,
        overdue: 0,
        all: 3,
      });
      expect(forChecker.value.rows).toHaveLength(2);
      const row = forChecker.value.rows.find((candidate) => candidate.id === mine.id);
      expect(row?.actions).toEqual(['open', 'copy-link', 'approve', 'reject']);
      expect(row?.reviewPermission).toBe(SYSTEM_REQUESTS_CATALOGUE_REVIEW.key);

      // The outsider reviews no area: nothing needs their review, and rows offer no decision.
      const forOutsider = await list(OUTSIDER);
      if (!forOutsider.ok) throw new Error('list failed');
      expect(forOutsider.value.counts['needs-my-review']).toBe(0);
      expect(forOutsider.value.rows.every((r) => r.actions.length === 2)).toBe(true);
    });

    it('shows an open request past its review date as overdue', async () => {
      await change(MAKER, 'a', { v: 1 }, { v: 2 });
      clock.advance(Temporal.Duration.from({ hours: 7 * 24 }));
      const result = await list(CHECKER, { view: 'overdue' });
      expect(result.ok && result.value.rows.map((r) => r.overdue)).toEqual([true]);
      const badge = await useCase(CountSystemRequests).execute(admin(CHECKER), {});
      expect(badge).toEqual({ ok: true, value: { needsMyReview: 1, overdue: 1 } });
    });

    it('counts for the dashboard what this admin may review, never their own requests', async () => {
      const mine = await change(MAKER, 'a', { v: 1 }, { v: 2 });
      await change(CHECKER, 'b', { v: 1 }, { v: 2 });
      const count = (who: CallContext, signal = new AbortController().signal) =>
        useCase(CountRequestsToReview).execute(who, {
          now: clock.now(),
          staleBefore: clock.now(),
          signal,
        });
      const due = (await requests.find(market, mine.id))?.reviewDueAt;
      expect(await count(admin(CHECKER))).toEqual({
        ok: true,
        value: { count: 1, overdue: 0, oldestAt: due },
      });
      // Reviews no area: nothing waits for them.
      expect(await count(admin(OUTSIDER))).toEqual({
        ok: true,
        value: { count: 0, overdue: 0, oldestAt: null },
      });
      clock.advance(Temporal.Duration.from({ hours: 7 * 24 }));
      // Overdue is a part of the count: the caller's own overdue request is in neither.
      expect(await count(admin(CHECKER))).toEqual({
        ok: true,
        value: { count: 1, overdue: 1, oldestAt: due },
      });
      // A review key that cannot be checked is an error, never a number that is too low.
      const check = authorisation.check;
      authorisation.check = (context, declaration) =>
        declaration.name === 'system-requests.review-area'
          ? Promise.reject(new Error('down'))
          : check(context, declaration);
      try {
        expect(await count(admin(CHECKER))).toEqual({
          ok: false,
          error: { code: 'access.unavailable' },
        });
      } finally {
        authorisation.check = check;
      }
      const stopped = new AbortController();
      stopped.abort();
      expect(await count(admin(CHECKER), stopped.signal)).toEqual({
        ok: false,
        error: { code: 'access.unavailable' },
      });
    });

    it('counts an open list past the cap of the view counts, so its last page is reached', async () => {
      const long = Object.create(requests) as InMemoryRequests;
      long.count = (_market, _filter, cap) => Promise.resolve(Math.min(27_306, cap));
      const read = await new ListSystemRequests(gate, { ...deps, requests: long }).execute(
        admin(CHECKER),
        { view: 'all', page: '1093', pageSize: '25' },
      );
      expect(read.ok && [read.value.total, read.value.counts.all]).toEqual([27_306, 10_000]);
      const deep = await list(CHECKER, { view: 'all', page: '40001', pageSize: '25' });
      expect(deep.ok).toBe(false);
    });

    it('pages with numbers and a total, or with a cursor, over the same rows', async () => {
      for (let n = 0; n < 7; n += 1) {
        clock.advance(Temporal.Duration.from({ minutes: 1 }));
        await change(MAKER, `s${n}`, { v: n }, { v: n + 1 });
      }
      const second = await list(CHECKER, { view: 'all', page: '2', pageSize: '3', sort: 'number' });
      expect(second.ok && second.value.rows.map((r) => r.number)).toEqual([4, 5, 6]);
      expect(second.ok && second.value.total).toBe(7);

      const seen: number[] = [];
      let cursor: string | null = null;
      do {
        const pageOf = await list(CHECKER, {
          view: 'all',
          pageSize: '3',
          sort: 'applied',
          direction: 'desc',
          ...(cursor === null ? {} : { cursor }),
        });
        if (!pageOf.ok) throw new Error('page failed');
        expect(pageOf.value.total).toBeNull();
        seen.push(...pageOf.value.rows.map((r) => r.number));
        cursor = pageOf.value.nextCursor;
      } while (cursor !== null);
      expect(seen).toEqual([7, 6, 5, 4, 3, 2, 1]);
    });

    it('searches by SR number or text, and filters by area, risk and author', async () => {
      await change(MAKER, 'list-paging', { v: 1 }, { v: 2 });
      await change(MAKER, 'cart-mode', { v: 1 }, { v: 2 }, { area: 'people' });
      const byNumber = await list(CHECKER, { view: 'all', q: 'SR-2' });
      expect(byNumber.ok && byNumber.value.rows.map((r) => r.subjectRef)).toEqual(['cart-mode']);
      const byText = await list(CHECKER, { view: 'all', q: 'PAGING' });
      expect(byText.ok && byText.value.rows.map((r) => r.subjectRef)).toEqual(['list-paging']);
      const byRisk = await list(CHECKER, { view: 'all', risk: 'high' });
      expect(byRisk.ok && byRisk.value.rows.map((r) => r.area)).toEqual(['people']);
      const byAuthor = await list(CHECKER, { view: 'all', requestedBy: CHECKER });
      expect(byAuthor.ok && byAuthor.value.rows).toEqual([]);
      // View counts follow the active filters: "Mine" with someone else as author is empty.
      const mineAsOther = await list(MAKER, { view: 'mine', requestedBy: CHECKER });
      expect(mineAsOther.ok && mineAsOther.value.counts.mine).toBe(0);
      expect(mineAsOther.ok && mineAsOther.value.rows).toEqual([]);
    });

    it('names the author, the decider and each history line, and labels the subject, batched per page', async () => {
      subjects.labels.set(`${market.marketId}:list-paging`, 'List paging');
      const decided = await change(MAKER, 'list-paging', { v: 1 }, { v: 2 });
      await useCase(ApproveSystemRequest).execute(admin(CHECKER), { requestId: decided.id });
      const open = await change(MAKER, 'cart-mode', { v: 1 }, { v: 2 });
      names.asked.length = 0;
      subjects.described.length = 0;

      const listed = await list(CHECKER, { view: 'all', sort: 'number' });
      if (!listed.ok) throw new Error('list failed');
      expect(
        listed.value.rows.map((row) => [
          row.id,
          row.requestedByName,
          row.decidedByName,
          row.subjectLabel,
        ]),
      ).toEqual([
        [decided.id, 'Maryam K.', 'Ali R.', 'List paging'],
        [open.id, 'Maryam K.', null, null],
      ]);
      // One names read and one describe per kind for the whole page.
      expect(names.asked).toEqual([[MAKER, CHECKER]]);
      expect(subjects.described).toEqual([['list-paging', 'cart-mode']]);

      const detail = await useCase(ViewSystemRequest).execute(admin(OUTSIDER), {
        requestId: decided.id,
      });
      expect(detail.ok && detail.value.activity.map((line) => [line.kind, line.actorName])).toEqual(
        [
          ['applied', 'Maryam K.'],
          ['approved', 'Ali R.'],
        ],
      );
      expect(detail.ok && detail.value.subjectLabel).toBe('List paging');
    });

    it('shows ids without names or labels when the sources fail or give a bad label', async () => {
      const bad = {
        a: 'Bell\u0007',
        b: 'x'.repeat(201),
        c: 'Store \u202Egnp.exe', // a right-to-left override
        d: 'Halal\u200BCorner', // a zero-width space
        e: 'Next\u0085line', // a C1 control
        f: 'Two\u2028lines', // the line separator
        g: 'Isolated \u2066text\u2069', // a bidi isolate
      };
      for (const [ref, label] of Object.entries(bad)) {
        subjects.labels.set(`${market.marketId}:${ref}`, label);
        await change(MAKER, ref, { v: 1 }, { v: 2 });
      }
      subjects.labels.set(`${market.marketId}:ok`, 'Café Ümit (Brisbane)');
      await change(MAKER, 'ok', { v: 1 }, { v: 2 });
      const labelled = await list(CHECKER, { view: 'all', sort: 'number' });
      expect(labelled.ok && labelled.value.rows.map((row) => row.subjectLabel)).toEqual([
        ...Object.keys(bad).map(() => null),
        'Café Ümit (Brisbane)',
      ]);
      names.refusing = true;
      subjects.describeFails = true;
      const failed = await list(CHECKER, { view: 'all' });
      expect(
        failed.ok &&
          failed.value.rows.every(
            (row) => row.requestedByName === null && row.subjectLabel === null,
          ),
      ).toBe(true);
    });

    it('gives the number of the newer request beside the id that superseded a row', async () => {
      const first = await change(MAKER, 'list-paging', { v: 1 }, { v: 2 });
      const second = await change(MAKER, 'list-paging', { v: 2 }, { v: 3 });
      const listed = await list(CHECKER, { view: 'all', sort: 'number' });
      expect(
        listed.ok &&
          listed.value.rows.map((row) => [row.number, row.supersededBy, row.supersededByNumber]),
      ).toEqual([
        [first.number, second.id, second.number],
        [second.number, null, null],
      ]);
      const detail = await useCase(ViewSystemRequest).execute(admin(CHECKER), {
        requestId: first.id,
      });
      expect(detail.ok && detail.value.supersededByNumber).toBe(second.number);
    });

    it('refuses a malformed query', async () => {
      const refused = await list(CHECKER, {
        view: 'everything',
        risk: 'extreme',
        page: '0',
        sort: 'random',
      });
      expect(refused).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      expect(await list(CHECKER, { page: '1', cursor: 'abc' })).toMatchObject({
        ok: false,
        error: { fields: [{ path: 'cursor', code: 'with-page' }] },
      });
      expect(await list(CHECKER, { cursor: 'not-base64-json' })).toMatchObject({
        ok: false,
        error: { fields: [{ path: 'cursor', code: 'format' }] },
      });
    });
  });

  describe('the impact count (detail only)', () => {
    const view = (who: Id<'Account'>, requestId: string, ctx = market) =>
      useCase(ViewSystemRequest).execute(admin(who, ctx), { requestId });
    const impactOfView = async (who: Id<'Account'>, requestId: string) => {
      const detail = await view(who, requestId);
      if (!detail.ok) throw new Error('view failed');
      return detail.value.impact;
    };
    /** Past the cache's lifetime, so the next view asks the module again. */
    const pastCache = () =>
      clock.advance(Temporal.Duration.from({ milliseconds: IMPACT_CACHE_TTL_MS }));

    it("shows the owning module's counts on an open request to its author and its reviewers", async () => {
      const items = [
        { label: 'products', count: 1240, atLeast: false },
        { label: 'offers', count: 3800, atLeast: true },
      ];
      subjects.impacts.set(`${market.marketId}:list-paging`, { items });
      const opened = await change(MAKER, 'list-paging', { v: 1 }, { v: 2 });
      expect(await impactOfView(CHECKER, opened.id)).toEqual({ items });
      expect(await impactOfView(MAKER, opened.id)).toEqual({ items });
      // The hook gets the request's values and the viewer's context, in the request's Market.
      expect(subjects.impactAsked).toEqual([
        {
          marketId: market.marketId,
          request: {
            requestId: opened.id,
            subjectRef: 'list-paging',
            before: { v: 1 },
            after: { v: 2 },
          },
        },
        expect.objectContaining({ marketId: market.marketId }),
      ]);
    });

    it('asks nothing and shows none to a viewer who may not see the values, or on a decided request', async () => {
      subjects.impacts.set(`${market.marketId}:list-paging`, {
        items: [{ label: 'products', count: 3, atLeast: false }],
      });
      const opened = await change(MAKER, 'list-paging', { v: 1 }, { v: 2 });
      // OUTSIDER sees the queue but reviews no area: no values, so no counts either.
      expect(await impactOfView(OUTSIDER, opened.id)).toBeNull();
      expect(subjects.impactAsked).toEqual([]);
      await useCase(ApproveSystemRequest).execute(admin(CHECKER), { requestId: opened.id });
      expect(await impactOfView(CHECKER, opened.id)).toBeNull();
      expect(subjects.impactAsked).toEqual([]);
    });

    it('shows none for a kind without the hook', async () => {
      const proposal = await propose(MAKER, 'spices');
      expect(await impactOfView(CHECKER, proposal.id)).toBeNull();
    });

    it("keeps the Market: the request's own Market's counts only, never found from another", async () => {
      subjects.impacts.set(`${market.marketId}:list-paging`, {
        items: [{ label: 'products', count: 5, atLeast: false }],
      });
      subjects.impacts.set(`${other.marketId}:list-paging`, {
        items: [{ label: 'products', count: 7, atLeast: false }],
      });
      const opened = await change(MAKER, 'list-paging', { v: 1 }, { v: 2 });
      expect(await impactOfView(CHECKER, opened.id)).toEqual({
        items: [{ label: 'products', count: 5, atLeast: false }],
      });
      expect(await view(CHECKER, opened.id, other)).toMatchObject({
        ok: false,
        error: { code: 'system-requests.not-found' },
      });
      expect(subjects.impactAsked.map((asked) => asked.marketId)).toEqual([market.marketId]);
    });

    it(`caps each count at ${MAX_IMPACT_COUNT} as "at least", and drops what is not a known whole count`, async () => {
      subjects.impacts.set(`${market.marketId}:list-paging`, {
        items: [
          { label: 'products', count: 25_000, atLeast: false },
          { label: 'offers', count: MAX_IMPACT_COUNT - 1, atLeast: false },
          { label: 'admins', count: MAX_IMPACT_COUNT, atLeast: false },
          { label: 'sellers', count: MAX_IMPACT_COUNT + 1, atLeast: false },
          { label: 'categories', count: MAX_IMPACT_COUNT + 1, atLeast: true },
          { label: 'products', count: 1, atLeast: false }, // a second products line
          { label: 'secrets', count: 1, atLeast: false },
          { label: 'sellers', count: -1, atLeast: false },
          { label: 'drafts', count: 1.5, atLeast: false },
          { label: 'filters', count: '4', atLeast: false },
          { label: 'categories', count: 4, atLeast: 'no' },
          null,
          { label: 'feature-sets', count: 0, atLeast: false },
        ],
      });
      const opened = await change(MAKER, 'list-paging', { v: 1 }, { v: 2 });
      expect(await impactOfView(CHECKER, opened.id)).toEqual({
        items: [
          { label: 'products', count: MAX_IMPACT_COUNT, atLeast: true },
          { label: 'offers', count: MAX_IMPACT_COUNT - 1, atLeast: false },
          { label: 'admins', count: MAX_IMPACT_COUNT, atLeast: true },
          { label: 'sellers', count: MAX_IMPACT_COUNT, atLeast: true },
          { label: 'categories', count: MAX_IMPACT_COUNT, atLeast: true },
          { label: 'feature-sets', count: 0, atLeast: false },
        ],
      });
    });

    it('shows none when the module answers null, nothing valid or another shape, or fails', async () => {
      const opened = await change(MAKER, 'list-paging', { v: 1 }, { v: 2 });
      const key = `${market.marketId}:list-paging`;
      expect(await impactOfView(CHECKER, opened.id)).toBeNull(); // the module answers null
      for (const answer of [
        { items: [] },
        { items: [{ label: 'secrets', count: 1, atLeast: false }] },
        { items: 'many' },
        'products: 3',
      ]) {
        pastCache();
        subjects.impacts.set(key, answer);
        expect(await impactOfView(CHECKER, opened.id)).toBeNull();
      }
      pastCache();
      subjects.impactMode = 'fail';
      // The page still answers, with everything else.
      expect(await view(CHECKER, opened.id)).toMatchObject({
        ok: true,
        value: { id: opened.id, subjectRef: 'list-paging', impact: null },
      });
    });

    it(`shows none when the module takes longer than its wait (${IMPACT_TIMEOUT_MS} ms on the page)`, async () => {
      subjects.impacts.set(`${market.marketId}:list-paging`, {
        items: [{ label: 'products', count: 5, atLeast: false }],
      });
      const opened = await change(MAKER, 'list-paging', { v: 1 }, { v: 2 });
      const detail = await view(CHECKER, opened.id);
      if (!detail.ok) throw new Error('view failed');
      expect(detail.value.impact).not.toBeNull();
      pastCache();
      subjects.impactMode = 'hang';
      // The view's own wait, shortened here: the hook never settles, and its signal aborts.
      expect(await impactOf(deps, admin(CHECKER), detail.value, 20)).toBeNull();
      const signal = subjects.impactSignals.at(-1);
      expect(signal?.aborted).toBe(true);
      // A timeout is not kept: the next view asks again.
      subjects.impactMode = 'answer';
      expect(await impactOfView(CHECKER, opened.id)).not.toBeNull();
      expect(subjects.impactSignals.at(-1)?.aborted).toBe(false);
    });

    it('keeps an answer for 30 s per request, state and viewer, then asks again', async () => {
      const key = `${market.marketId}:list-paging`;
      subjects.impacts.set(key, { items: [{ label: 'products', count: 5, atLeast: false }] });
      const opened = await change(MAKER, 'list-paging', { v: 1 }, { v: 2 });
      expect(await impactOfView(CHECKER, opened.id)).toEqual({
        items: [{ label: 'products', count: 5, atLeast: false }],
      });
      subjects.impacts.set(key, { items: [{ label: 'products', count: 6, atLeast: false }] });
      // Reopened within the lifetime: the kept answer, the module is not asked.
      clock.advance(Temporal.Duration.from({ milliseconds: IMPACT_CACHE_TTL_MS - 1 }));
      expect(await impactOfView(CHECKER, opened.id)).toEqual({
        items: [{ label: 'products', count: 5, atLeast: false }],
      });
      expect(subjects.impactAsked).toHaveLength(1);
      // Another viewer is asked for on their own (each module checks the viewer's keys).
      expect(await impactOfView(MAKER, opened.id)).toEqual({
        items: [{ label: 'products', count: 6, atLeast: false }],
      });
      expect(subjects.impactAsked).toHaveLength(2);
      // Expired: asked again.
      clock.advance(Temporal.Duration.from({ milliseconds: 1 }));
      expect(await impactOfView(CHECKER, opened.id)).toEqual({
        items: [{ label: 'products', count: 6, atLeast: false }],
      });
      expect(subjects.impactAsked).toHaveLength(3);
      // A null answer is kept too; a failure is not.
      subjects.impacts.delete(key);
      pastCache();
      expect(await impactOfView(CHECKER, opened.id)).toBeNull();
      expect(await impactOfView(CHECKER, opened.id)).toBeNull();
      expect(subjects.impactAsked).toHaveLength(4);
      pastCache();
      subjects.impactMode = 'fail';
      expect(await impactOfView(CHECKER, opened.id)).toBeNull();
      expect(await impactOfView(CHECKER, opened.id)).toBeNull();
      expect(subjects.impactAsked).toHaveLength(6);
    });

    it('bounds the cache, dropping the oldest answer first', () => {
      const cache = new ImpactCache(IMPACT_CACHE_TTL_MS, 2);
      const now = clock.now();
      const keyOf = (requestId: string) => ({
        marketId: market.marketId,
        requestId,
        status: 'open',
        supersededBy: null,
        viewerId: CHECKER,
      });
      const impact = { items: [{ label: 'products' as const, count: 1, atLeast: false }] };
      cache.set(keyOf('a'), impact, now);
      cache.set(keyOf('b'), impact, now);
      cache.set(keyOf('c'), impact, now);
      expect(cache.size).toBe(2);
      expect(cache.get(keyOf('a'), now)).toBeUndefined();
      expect(cache.get(keyOf('c'), now)).toEqual(impact);
      // Another Market or a decided state is another entry.
      expect(cache.get({ ...keyOf('c'), marketId: other.marketId }, now)).toBeUndefined();
      expect(cache.get({ ...keyOf('c'), status: 'approved' }, now)).toBeUndefined();
    });

    it('waits for the page at most its bound, then shows the request without counts', async () => {
      const opened = await change(MAKER, 'list-paging', { v: 1 }, { v: 2 });
      subjects.impactMode = 'hang';
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
      try {
        const pending = view(CHECKER, opened.id);
        await jest.advanceTimersByTimeAsync(IMPACT_TIMEOUT_MS);
        expect(await pending).toMatchObject({ ok: true, value: { id: opened.id, impact: null } });
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('comments', () => {
    it('adds a comment to the history and counts it, on any status', async () => {
      const opened = await change(MAKER, 'a', { v: 1 }, { v: 2 });
      await useCase(ApproveSystemRequest).execute(admin(CHECKER), { requestId: opened.id });
      const commented = await useCase(CommentOnSystemRequest).execute(admin(OUTSIDER), {
        requestId: opened.id,
        body: 'Checked with finance',
      });
      expect(commented).toMatchObject({ ok: true, value: { kind: 'commented', actor: OUTSIDER } });
      const view = await useCase(ViewSystemRequest).execute(admin(MAKER), { requestId: opened.id });
      expect(view.ok && view.value.commentCount).toBe(1);
      expect(view.ok && view.value.activity.map((line) => line.kind)).toEqual([
        'applied',
        'approved',
        'commented',
      ]);
      expect(
        await useCase(CommentOnSystemRequest).execute(admin(OUTSIDER), {
          requestId: opened.id,
          body: 'x'.repeat(2001),
        }),
      ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    });
  });

  describe('the review policy', () => {
    it('shows the defaults when nothing is stored', async () => {
      const view = await useCase(ViewReviewPolicy).execute(admin(MAKER), {});
      if (!view.ok) throw new Error('view failed');
      expect(view.value.areas.find((area) => area.area === 'people')).toMatchObject({
        enabled: true,
        risk: 'high',
        version: 0,
      });
      expect(view.value.reviewDueDays).toMatchObject({ reviewDueDays: 7, version: 0 });
      expect(await useCase(ViewReviewPolicy).execute(admin(STRANGER), {})).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
    });

    it('names who last changed each area and the review period, and null when unreadable', async () => {
      stepUp.grant(CHECKER, SYSTEM_REQUESTS_POLICY_CHANGE_STEP_UP);
      const changed = await useCase(ChangeAreaReviewPolicy).execute(admin(CHECKER), {
        area: 'content',
        enabled: true,
        risk: 'low',
        expectedVersion: 0,
        note: 'Review page edits',
      });
      expect(changed).toMatchObject({
        ok: true,
        value: { value: { updatedBy: CHECKER, updatedByName: 'Ali R.' } },
      });
      stepUp.grant(CHECKER, SYSTEM_REQUESTS_POLICY_CHANGE_STEP_UP);
      const days = await useCase(ChangeReviewDueDays).execute(admin(CHECKER), {
        reviewDueDays: 3,
        expectedVersion: 0,
        note: 'Faster',
      });
      expect(days).toMatchObject({
        ok: true,
        value: { value: { updatedBy: CHECKER, updatedByName: 'Ali R.' } },
      });
      const view = await useCase(ViewReviewPolicy).execute(admin(MAKER), {});
      if (!view.ok) throw new Error('view failed');
      expect(view.value.areas.find((area) => area.area === 'content')?.updatedByName).toBe(
        'Ali R.',
      );
      expect(view.value.areas.find((area) => area.area === 'people')).toMatchObject({
        updatedBy: null,
        updatedByName: null,
      });
      expect(view.value.reviewDueDays.updatedByName).toBe('Ali R.');
      names.refusing = true;
      const unnamed = await useCase(ViewReviewPolicy).execute(admin(MAKER), {});
      expect(unnamed.ok && unnamed.value.areas.find((a) => a.area === 'content')).toMatchObject({
        updatedBy: CHECKER,
        updatedByName: null,
      });
      expect(unnamed.ok && unnamed.value.reviewDueDays.updatedByName).toBeNull();
    });

    it('changes an area under a step-up proof and opens a high-risk review of the change', async () => {
      const input = {
        area: 'content',
        enabled: true,
        risk: 'medium',
        expectedVersion: 0,
        note: 'Review page edits from now on',
      };
      expect(await useCase(ChangeAreaReviewPolicy).execute(admin(OUTSIDER), input)).toEqual({
        ok: false,
        error: { code: 'second-factor.required', actionKey: SYSTEM_REQUESTS_POLICY_CHANGE_STEP_UP },
      });
      stepUp.grant(OUTSIDER, SYSTEM_REQUESTS_POLICY_CHANGE_STEP_UP);
      const changed = await useCase(ChangeAreaReviewPolicy).execute(admin(OUTSIDER), input);
      expect(changed).toMatchObject({
        ok: true,
        value: { value: { enabled: true, risk: 'medium', version: 1 }, request: { risk: 'high' } },
      });
      expect(await recorder.areaPolicy(admin(MAKER), 'content')).toEqual({
        enabled: true,
        risk: 'medium',
      });
      // A stale version is refused.
      stepUp.grant(OUTSIDER, SYSTEM_REQUESTS_POLICY_CHANGE_STEP_UP);
      expect(
        await useCase(ChangeAreaReviewPolicy).execute(admin(OUTSIDER), { ...input, risk: 'low' }),
      ).toEqual({ ok: false, error: { code: 'system-requests.policy-conflict' } });

      // A people reviewer rejects the change (high risk: step-up), and the policy returns.
      const requestId = changed.ok ? changed.value.request?.id : undefined;
      stepUp.grant(CHECKER, SYSTEM_REQUESTS_DECIDE_HIGH_STEP_UP);
      const rejected = await useCase(RejectSystemRequest).execute(admin(CHECKER), {
        requestId,
        reason: 'Not this quarter',
      });
      expect(rejected).toMatchObject({ ok: true, value: { status: 'reverted' } });
      expect(await recorder.areaPolicy(admin(MAKER), 'content')).toEqual({
        enabled: false,
        risk: 'low',
      });
      expect(policy.areaRows.get(`${market.marketId}:content`)?.version).toBe(2);
      // The revert opened no new request.
      expect(requests.rows).toHaveLength(1);
    });

    it('changes the review period, which sets the due date of later requests', async () => {
      stepUp.grant(OUTSIDER, SYSTEM_REQUESTS_POLICY_CHANGE_STEP_UP);
      const changed = await useCase(ChangeReviewDueDays).execute(admin(OUTSIDER), {
        reviewDueDays: 3,
        expectedVersion: 0,
        note: 'Faster reviews',
      });
      expect(changed).toMatchObject({ ok: true, value: { value: { reviewDueDays: 3 } } });
      const later = await change(MAKER, 'a', { v: 1 }, { v: 2 });
      expect(later.reviewDueAt).toEqual(START.add({ hours: 3 * 24 }));
      expect(
        await useCase(ChangeReviewDueDays).execute(admin(OUTSIDER), {
          reviewDueDays: 91,
          expectedVersion: 1,
          note: 'x',
        }),
      ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    });

    it('refuses a policy change in an acting-as session', async () => {
      expect(
        await changeAreaPolicy(deps, actingAs(OUTSIDER), {
          area: 'content',
          enabled: true,
          risk: 'low',
          expectedVersion: 0,
          note: 'x',
        }),
      ).toEqual({ ok: false, error: { code: 'access.denied' } });
    });
  });
});

describe('the reverter registry', () => {
  const reverter = { revert: () => Promise.resolve('reverted' as const) };
  const applier = {
    apply: () => Promise.resolve('applied' as const),
    check: () => Promise.resolve('ok' as const),
  };

  it('takes the same areas and risks as the platform port the modules call', () => {
    // A compile-time check: the port's lists and system-requests' own lists are one.
    const areas: readonly ChangeReviewArea[] = POLICY_AREAS;
    const policyAreas: readonly PolicyArea[] = [] as ChangeReviewArea[];
    const risks: readonly ChangeReviewRisk[] = RISKS;
    const ownRisks: readonly Risk[] = [] as ChangeReviewRisk[];
    expect([areas.length, policyAreas.length, risks.length, ownRisks.length]).toEqual([7, 0, 3, 0]);
  });

  it('takes a kind of the registering module once, in one area, and nothing after it is sealed', () => {
    const registry = new ReverterRegistry(FLOW_OWNERS);
    const register = (...args: Parameters<typeof registry.facade.register>) =>
      registry.facade.register(...args);
    register(SETTINGS_REGISTRAR, 'settings.market-setting', 'catalogue', reverter);
    expect(() =>
      register(SETTINGS_REGISTRAR, 'settings.market-setting', 'catalogue', reverter),
    ).toThrow(ReverterRegistryError);
    // The same kind as an applier is a second registration too.
    expect(() =>
      registry.facade.registerApplier(
        SETTINGS_REGISTRAR,
        'settings.market-setting',
        'catalogue',
        DELETE_KEY,
        applier,
      ),
    ).toThrow(ReverterRegistryError);
    expect(() => register(SETTINGS_REGISTRAR, 'catalog.product', 'catalogue', reverter)).toThrow(
      ReverterRegistryError,
    );
    expect(() => register(SETTINGS_REGISTRAR, 'settings', 'catalogue', reverter)).toThrow(
      ReverterRegistryError,
    );
    // Only system-requests registers in the review-policy area, and not through the facade.
    expect(() =>
      register(SETTINGS_REGISTRAR, 'settings.policy', 'review-policy' as never, reverter),
    ).toThrow(ReverterRegistryError);
    expect(() =>
      registry.register(SETTINGS_REGISTRAR, 'settings.policy', 'review-policy', reverter),
    ).toThrow(ReverterRegistryError);
    // The facade hands out no lookup.
    expect(Object.keys(registry.facade)).toEqual(['register', 'registerApplier']);
    registry.seal();
    expect(() => register(CATALOG_REGISTRAR, 'catalog.product', 'catalogue', reverter)).toThrow(
      ReverterRegistryError,
    );
    expect(registry.find('settings.market-setting')).toEqual({
      mode: 'review',
      module: 'settings',
      reverter,
      applier: null,
      hooks: reverter,
      area: 'catalogue',
    });
    expect(registry.find('catalog.product')).toBeNull();
  });

  it('binds the module to its registrar: a module name, a copy or a second registrar is refused', () => {
    const registry = new ReverterRegistry();
    // A plain name or an object that only looks like a registrar is no identity.
    for (const forged of [
      'settings',
      { module: 'settings' },
      { ...SETTINGS_REGISTRAR },
      Object.create(SETTINGS_REGISTRAR) as object,
      null,
    ]) {
      expect(() =>
        registry.facade.register(
          forged as never,
          'settings.market-setting',
          'marketplace',
          reverter,
        ),
      ).toThrow(ReverterRegistryError);
      expect(() =>
        registry.facade.registerApplier(
          forged as never,
          'settings.market-setting',
          'marketplace',
          DELETE_KEY,
          applier,
        ),
      ).toThrow(ReverterRegistryError);
    }
    registry.facade.register(
      SETTINGS_REGISTRAR,
      'settings.market-setting',
      'marketplace',
      reverter,
    );
    // Another module creating a registrar under settings' name fails at boot, whatever its kind.
    const impostor = createSystemChangeRegistrar('settings');
    expect(() =>
      registry.facade.register(impostor, 'settings.other-setting', 'marketplace', reverter),
    ).toThrow(/second registrar/);
    // The error names where each registrar was created.
    expect(() =>
      registry.facade.register(impostor, 'settings.other-setting', 'marketplace', reverter),
    ).toThrow(
      /first created at .*system-requests\.spec\.ts:\d+.*second at .*system-requests\.spec\.ts:\d+/,
    );
    expect(registry.find('settings.other-setting')).toBeNull();
    // The real registrar keeps working.
    registry.facade.register(SETTINGS_REGISTRAR, 'settings.listing', 'marketplace', reverter);
    expect(registry.kinds()).toEqual(['settings.listing', 'settings.market-setting']);
  });

  it('takes a kind only in an area its module owns (the application owners)', () => {
    expect(AREA_OWNERS).toEqual({
      people: ['identity'],
      money: ['commission-payouts', 'loyalty', 'memberships', 'wallet'],
      delivery: ['shipping'],
      catalogue: ['catalog'],
      certification: ['certification'],
      marketplace: ['settings'],
      content: ['notifications'],
      'review-policy': ['system-requests'],
    });
    expect(Object.isFrozen(AREA_OWNERS)).toBe(true);
    expect(Object.isFrozen(AREA_OWNERS.money)).toBe(true);
    const registry = new ReverterRegistry();
    const identity = createSystemChangeRegistrar('identity');
    const wallet = createSystemChangeRegistrar('wallet');
    const payouts = createSystemChangeRegistrar('commission-payouts');
    // Each in its own area.
    registry.facade.register(
      SETTINGS_REGISTRAR,
      'settings.market-setting',
      'marketplace',
      reverter,
    );
    registry.facade.register(identity, 'identity.platform-role', 'people', reverter);
    registry.facade.register(wallet, 'wallet.market-status', 'money', reverter);
    registry.facade.register(payouts, 'commission-payouts.commission-rate', 'money', reverter);
    registry.facade.registerApplier(
      CATALOG_REGISTRAR,
      'catalog.category-discard',
      'catalogue',
      DELETE_KEY,
      applier,
    );
    // Not in another module's area, nor in content (the texts of the emails), as a reverter or an applier.
    expect(() =>
      registry.facade.register(SETTINGS_REGISTRAR, 'settings.people', 'people', reverter),
    ).toThrow(/does not own/);
    expect(() =>
      registry.facade.register(identity, 'identity.listing', 'marketplace', reverter),
    ).toThrow(/does not own/);
    expect(() => registry.facade.register(wallet, 'wallet.content', 'content', reverter)).toThrow(
      /does not own/,
    );
    expect(() =>
      registry.facade.registerApplier(
        CATALOG_REGISTRAR,
        'catalog.money',
        'money',
        DELETE_KEY,
        applier,
      ),
    ).toThrow(/does not own/);
    // The review policy's own kinds only from system-requests' registrar.
    registry.register(SYSTEM_REQUESTS_SYSTEM_CHANGES, POLICY_AREA_KIND, 'review-policy', reverter);
    expect(() =>
      registry.register(SYSTEM_REQUESTS_SYSTEM_CHANGES, 'system-requests.money', 'money', reverter),
    ).toThrow(/does not own/);
    expect(registry.kinds()).toEqual([
      'catalog.category-discard',
      'commission-payouts.commission-rate',
      'identity.platform-role',
      'settings.market-setting',
      'system-requests.policy-area',
      'wallet.market-status',
    ]);
  });

  it('refuses a kind outside the module prefix when the registrar builds the provider', () => {
    expect(() => createSystemChangeRegistrar('Settings')).toThrow();
    expect(() => createSystemChangeRegistrar('')).toThrow();
    expect(() => createSystemChangeRegistrar('settings.x')).toThrow();
    const token = Symbol('REVERTER');
    expect(() => SETTINGS_REGISTRAR.reverter('catalog.product', 'catalogue', token)).toThrow(
      /its kinds start with "settings."/,
    );
    expect(() => SETTINGS_REGISTRAR.reverter('settingsx.product', 'marketplace', token)).toThrow();
    expect(() =>
      CATALOG_REGISTRAR.applier('identity.account-delete', 'people', DELETE_KEY, token),
    ).toThrow();
    // The provider it builds registers through the registrar itself, never a name.
    const provider = SETTINGS_REGISTRAR.reverter('settings.market-setting', 'marketplace', token);
    const registry = new ReverterRegistry();
    const factory = (provider as { useFactory: (...args: unknown[]) => unknown }).useFactory;
    expect(factory(registry.facade, reverter)).toBe('settings.market-setting');
    expect(registry.find('settings.market-setting')).toMatchObject({ area: 'marketplace' });
    expect(() => factory(registry.facade, reverter)).toThrow(/registered twice/);
    expect(Object.isFrozen(SETTINGS_REGISTRAR)).toBe(true);
  });

  it('takes an applier only with a permission key, apply and check, never in the review-policy area', () => {
    const registry = new ReverterRegistry(FLOW_OWNERS);
    expect(() =>
      registry.facade.registerApplier(
        CATALOG_REGISTRAR,
        'catalog.category',
        'catalogue',
        DELETE_KEY,
        { apply: applier.apply } as never,
      ),
    ).toThrow(ReverterRegistryError);
    for (const permission of ['', 'Delete', undefined]) {
      expect(() =>
        registry.facade.registerApplier(
          CATALOG_REGISTRAR,
          'catalog.category',
          'catalogue',
          permission as never,
          applier,
        ),
      ).toThrow(ReverterRegistryError);
    }
    expect(() =>
      registry.registerApplier(
        SYSTEM_REQUESTS_SYSTEM_CHANGES,
        'system-requests.x',
        'review-policy',
        DELETE_KEY,
        applier,
      ),
    ).toThrow(ReverterRegistryError);
    registry.facade.registerApplier(
      CATALOG_REGISTRAR,
      'catalog.category',
      'catalogue',
      DELETE_KEY,
      applier,
    );
    expect(registry.find('catalog.category')).toMatchObject({
      mode: 'approval',
      applier,
      permissions: [DELETE_KEY],
    });
    // Several keys: all are required; an empty list or a bad key is refused.
    registry.facade.registerApplier(
      CATALOG_REGISTRAR,
      'catalog.products-move',
      'catalogue',
      [DELETE_KEY, 'catalog.product.approve'],
      applier,
    );
    expect(registry.find('catalog.products-move')).toMatchObject({
      permissions: [DELETE_KEY, 'catalog.product.approve'],
    });
    for (const keys of [[], [DELETE_KEY, 'Bad']]) {
      expect(() =>
        registry.facade.registerApplier(
          CATALOG_REGISTRAR,
          'catalog.other',
          'catalogue',
          keys,
          applier,
        ),
      ).toThrow(ReverterRegistryError);
    }
    expect(() =>
      registry.facade.register(CATALOG_REGISTRAR, 'catalog.category', 'catalogue', {
        revert: () => Promise.resolve('reverted' as const),
      }),
    ).toThrow(ReverterRegistryError);
  });
});
