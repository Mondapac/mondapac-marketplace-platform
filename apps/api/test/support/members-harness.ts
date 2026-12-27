import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from './pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from './test-config';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import type { ProposedChange } from '../../src/platform/change-review/change-review';
import { ExceljsSheetWriter } from '../../src/platform/list-export';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import {
  MEMBERSHIPS_MEMBER_GRANT,
  MEMBERSHIPS_PLAN_MANAGE,
} from '../../src/modules/memberships/contracts/permissions';
import { BUYER_CLUB_KEY, buyerClubPlans } from '../../src/modules/memberships/domain/buyer-club';
import { ConfigMarketFacts } from '../../src/modules/memberships/infrastructure/config-market-facts';
import type { MembersDependencies } from '../../src/modules/memberships/application/members-dependencies';
import type { BuyerName } from '../../src/modules/memberships/application/ports/member-directory';
import { EvaluateBuyer } from '../../src/modules/memberships/application/use-cases/evaluate-buyer.use-case';
import { SeedBuyerClub } from '../../src/modules/memberships/application/use-cases/seed-buyer-club.use-case';
import { SeedSellerPlans } from '../../src/modules/memberships/application/use-cases/seed-seller-plans.use-case';
import {
  InMemoryMemberList,
  InMemoryMemberMoves,
} from '../../src/modules/memberships/application/testing/in-memory-member-list';
import { InMemoryMembers } from '../../src/modules/memberships/application/testing/in-memory-members';
import { InMemoryMemberships } from '../../src/modules/memberships/application/testing/in-memory-memberships';
import { InMemoryPlanBuilder } from '../../src/modules/memberships/application/testing/in-memory-plan-builder';
import { PurchaseLedger } from '../../src/modules/memberships/application/testing/purchase-ledger';
import { FakeTaxTopics } from './fake-tax-topics';

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
export const T0 = Temporal.Instant.from('2026-12-24T09:00:00Z');

export const testId = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
export const ADMIN = testId<'Account'>(0xad);

/** The Members list and its actions over in-memory stores, with the buyer club open. */
export class MembersHarness {
  readonly market: MarketContext;
  readonly clock = new FixedClock(T0);
  readonly builder = new InMemoryPlanBuilder();
  readonly members = new InMemoryMembers();
  readonly ledger = new PurchaseLedger();
  readonly moves = new InMemoryMemberMoves();
  readonly audit: AuditEntry[] = [];
  readonly proposed: ProposedChange[] = [];
  /** The step-up actions a code was spent for. */
  readonly codes: string[] = [];
  readonly names = new Map<Id<'Account'>, BuyerName>();
  /** The keys the admin holds, for the row actions. */
  readonly held = new Set<string>([MEMBERSHIPS_MEMBER_GRANT.key, MEMBERSHIPS_PLAN_MANAGE.key]);
  /** Whether the Market reviews the area of the over-limit moves. */
  reviewed = true;
  hasCode = true;
  directory: 'open' | 'denied' | 'unavailable' = 'open';
  readonly gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  readonly deps: MembersDependencies;
  readonly currency: string;
  /** One whole unit of the Market's currency, in minor units. */
  readonly unit: number;

  constructor(code: string) {
    this.market = testMarketContext(code, 'default');
    this.members.isOn = (programId) =>
      this.builder.programs.find((p) => p.id === programId)?.status === 'on';
    const { defaultCurrency: currency } = markets.get(this.market.marketId);
    this.currency = currency;
    this.unit = buyerClubPlans(currency)[2]!.draft.offers[0]!.price!.amountMinor / 99;
    const probe = (key: string) => ({
      execute: () => Promise.resolve({ ok: this.held.has(key) }),
    });
    const directory = () => (this.directory === 'open' ? null : this.directory);
    this.deps = {
      unitOfWork: new FakeUnitOfWork(),
      memberships: new InMemoryMemberships(),
      liveAdmin: { holds: () => Promise.resolve(false) },
      planBuilder: this.builder,
      members: this.members,
      purchases: this.ledger,
      marketFacts: new ConfigMarketFacts(markets, new FakeTaxTopics()),
      sellers: {
        storeNames: (_c, ids) => Promise.resolve(new Map(ids.map((id) => [id, `Store ${id}`]))),
      },
      audit: {
        record: (_context: CallContext, entry: AuditEntry) => {
          this.audit.push(entry);
          return Promise.resolve();
        },
      },
      stepUp: {
        consume: (_context, action) => {
          if (!this.hasCode) {
            return Promise.resolve(err({ code: 'second-factor.required', actionKey: action }));
          }
          this.codes.push(action);
          return Promise.resolve(ok({ sessionId: testId<'Session'>(0x61), verifiedAt: T0 }));
        },
      },
      ids: new SequenceIdGenerator(this.clock),
      clock: this.clock,
      list: new InMemoryMemberList(
        () => this.members,
        (programId) => this.builder.programs.find((p) => p.id === programId)?.audience,
      ),
      moves: this.moves,
      buyers: {
        names: (_c, ids) =>
          Promise.resolve(
            directory() ?? new Map([...this.names].filter(([account]) => ids.includes(account))),
          ),
        search: (_c, term) =>
          Promise.resolve(
            directory() ?? {
              ids: [...this.names]
                .filter(([, { displayName }]) => displayName?.includes(term))
                .map(([account]) => account),
              capped: false,
            },
          ),
      },
      storeSearch: { search: () => Promise.resolve({ ids: [], capped: false }) },
      proposer: {
        proposeChange: (_c, change) => {
          if (!this.reviewed) return Promise.resolve(ok(null));
          this.proposed.push(change);
          return Promise.resolve(ok({ id: testId<'SystemRequest'>(0x5e), number: 7 } as never));
        },
      },
      probes: {
        [MEMBERSHIPS_MEMBER_GRANT.key]: probe(MEMBERSHIPS_MEMBER_GRANT.key),
        [MEMBERSHIPS_PLAN_MANAGE.key]: probe(MEMBERSHIPS_PLAN_MANAGE.key),
      },
      sheetWriter: new ExceljsSheetWriter(),
    };
  }

  readonly system = () => testCallContext(this.market, 'system', 'members-sys-abcd');
  readonly admin = (accountId = ADMIN): CallContext =>
    testCallContext(
      this.market,
      testAuthenticatedActor(this.market, {
        population: 'admin',
        accountId,
        sellerId: null,
        sessionId: testId<'Session'>(0x61),
      }),
      'members-abcd',
    );

  /** Seeds both programs and puts the club in force: what build PR 0.4 will let an admin do. */
  async open(): Promise<void> {
    await new SeedSellerPlans(this.gate, this.deps).execute(this.system(), {});
    await new SeedBuyerClub(this.gate, this.deps).execute(this.system(), {});
    const index = this.builder.programs.findIndex((p) => p.key === BUYER_CLUB_KEY);
    this.builder.programs[index] = { ...this.builder.programs[index]!, status: 'on' };
    for (const draft of this.builder.drafts.splice(0)) {
      await this.builder.addPublishedVersion(this.market, {
        id: this.deps.ids.next<'MembershipPlanVersion'>(),
        planId: draft.planId,
        number: 1,
        content: draft.content,
        publishedAt: T0,
        publishedBy: null,
        offers: [],
        reason: null,
        appliesToMembers: false,
      });
    }
  }

  programId = () => this.builder.programs.find((p) => p.key === BUYER_CLUB_KEY)!.id;
  planId = (key: string) => this.builder.plans.find((plan) => plan.key === key)!.id;

  /** A customer with a name, on no plan yet. */
  customer(n: number, displayName: string | null = `Buyer ${n}`): Id<'Account'> {
    const account = testId<'Account'>(0xb00 + n);
    this.names.set(account, { displayName, email: `buyer${n}@x.test` });
    return account;
  }
  /** A customer the evaluation put on Bronze. */
  async member(n: number, displayName?: string | null): Promise<Id<'Account'>> {
    const account = this.customer(n, displayName);
    await new EvaluateBuyer(this.gate, this.deps).execute(this.system(), { accountId: account });
    return account;
  }
  /** The key of the plan the member's row holds; null: none. */
  readonly levelOf = (account: string): string | null => {
    const id = this.members.members.find((row) => row.memberId === account)?.plan?.id;
    return this.builder.plans.find((plan) => plan.id === id)?.key ?? null;
  };
}
