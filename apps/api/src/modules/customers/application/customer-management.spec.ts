import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { RecordingSecurityEvents } from '../../../../test/support/recording-security-events';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { AuthorisationCheck, StepUpProofConsumer } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { CustomerListRow } from '../domain/customer-list';
import type { CustomerManagementDependencies } from './customer-management-dependencies';
import type { IdentityManagementPeer } from './ports/customer-management-peers';
import type { SheetWriter } from './ports/sheet-writer';
import { ActorOrMarketDayZone } from '../infrastructure/actor-or-market-day-zone';
import { FakeStandingPeers } from './testing/fake-standing-peers';
import { InMemoryCustomerList } from './testing/in-memory-customer-list';
import { MemoryAdminActionLimits } from './testing/memory-admin-action-limits';
import {
  FakeNoteCipher,
  InMemoryCustomerGroups,
  InMemoryCustomerNotes,
  InMemoryCustomerTimeline,
} from './testing/in-memory-customer-management';
import { CustomerGroupUsageRegistry } from '../contracts/group-usage';
import { InMemoryAddresses, ReversibleAddressCipher } from './testing/in-memory-address-book';
import { AdminCustomerAddressReveal } from './use-cases/admin-customer-address-reveal.use-case';
import { AdminCustomerAddresses } from './use-cases/admin-customer-addresses.use-case';
import { AdminCustomerGroupCreate } from './use-cases/admin-customer-group-create.use-case';
import { AdminCustomerGroupMembersAdd } from './use-cases/admin-customer-group-members-add.use-case';
import { AdminCustomerGroupMembersRemove } from './use-cases/admin-customer-group-members-remove.use-case';
import { AdminCustomerGroupPreview } from './use-cases/admin-customer-group-preview.use-case';
import { AdminCustomerGroupUpdate } from './use-cases/admin-customer-group-update.use-case';
import { AdminCustomerGroupView } from './use-cases/admin-customer-group-view.use-case';
import { AdminCustomerGroupsList } from './use-cases/admin-customer-groups-list.use-case';
import { AdminCustomerNoteAdd } from './use-cases/admin-customer-note-add.use-case';
import { AdminCustomerNotesList } from './use-cases/admin-customer-notes-list.use-case';
import { AdminCustomerRename } from './use-cases/admin-customer-rename.use-case';
import { AdminCustomerTimeline } from './use-cases/admin-customer-timeline.use-case';
import { AdminCustomerTimelineExport } from './use-cases/admin-customer-timeline-export.use-case';
import { ReadCustomerGroupMembership } from './use-cases/read-customer-group-membership.use-case';
import { CustomerReviewEventsCheck } from './use-cases/customer-review-events-check.use-case';
import { CustomerConsentEventsCheck } from './use-cases/customer-consent-events-check.use-case';

// Customers management phase 2 (PR 2a) in memory, on both Market fixtures: manual groups (access
// keys, names unique whatever the case, versions, archive, members by ids and by "select all
// matching", caps, audit rows and timeline entries), the membership read promotions asks, admin
// notes (sealed, paged, a destroyed key), the activity timeline (filters, paging, the page-open
// audit row, the export behind a step-up) and the admin rename through identity.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const NOW = Temporal.Instant.from('2026-11-15T12:00:00Z');
const VIEW = 'customers.customers.view';
const MANAGE = 'customers.groups.manage';
const NOTES = 'customers.customer-notes.write';
const EDIT = 'customers.customers.edit';
const EXPORT = 'customers.customers.export';
const REVEAL = 'customers.customer-address.reveal';
const REVIEWS = 'reviews.customer-review.view';
const CONSENT = 'legal.customer-consent.view';

describe.each(['AU', 'ZZ'] as const)('customers management in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const otherMarket: MarketContext = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const clock = new FixedClock(NOW);
  const ids = new SequenceIdGenerator(clock);

  const row = (overrides: Partial<CustomerListRow> = {}): CustomerListRow => ({
    accountId: ids.next<'Account'>(),
    email: `${ids.next<'Account'>()}@example.test`,
    groups: [],
    displayName: null,
    status: 'active',
    emailVerified: true,
    signedUpAt: NOW.subtract({ hours: 24 * 30 }),
    firstOrderAt: null,
    lastOrderAt: null,
    orderCount: 0,
    spentMinor: 0n,
    currency: null,
    refundCount: 0,
    refundedMinor: 0n,
    ...overrides,
  });

  function setup() {
    const held = new Map<string, readonly string[]>();
    const check: AuthorisationCheck = {
      check: (context, declaration) => {
        const actor = context.actor;
        if (declaration.rule.kind === 'system') {
          return Promise.resolve(
            actor.kind === 'system'
              ? { allowed: true }
              : { allowed: false, denial: { code: 'access.denied' } },
          );
        }
        const keys = actor.kind === 'authenticated' ? (held.get(actor.accountId) ?? []) : [];
        const needs = declaration.rule.kind === 'permissions' ? declaration.rule.allOf : [];
        return Promise.resolve(
          needs.every((key) => keys.includes(key))
            ? { allowed: true }
            : { allowed: false, denial: { code: 'access.denied' } },
        );
      },
    };
    const gate = createUseCaseGate(markets, check);
    const audits: AuditEntry[] = [];
    const audit: AuditWriter = {
      record: (_context, entry) => {
        audits.push(entry);
        return Promise.resolve();
      },
    };
    const unitOfWork = {
      run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => work(),
    } as unknown as UnitOfWork;
    const listReader = new InMemoryCustomerList();
    const groups = new InMemoryCustomerGroups(listReader);
    const notes = new InMemoryCustomerNotes();
    const noteCipher = new FakeNoteCipher();
    const timeline = new InMemoryCustomerTimeline(listReader);
    const stepUp = { refuse: null as null | 'second-factor.required' };
    const consumer: StepUpProofConsumer = {
      consume: (_context: CallContext, actionKey: string) =>
        Promise.resolve(
          stepUp.refuse !== null
            ? err({ code: stepUp.refuse, actionKey })
            : ok({ sessionId: ids.next<'Session'>(), verifiedAt: NOW }),
        ),
    };
    const sheetWriter: SheetWriter = {
      xlsx: async function* (_name, rows) {
        for await (const r of rows) yield new TextEncoder().encode(r.join('\t') + '\n');
      },
    };
    const renames: { accountId: string; displayName: string }[] = [];
    const identity: IdentityManagementPeer = {
      renameCustomerForAdmin: (_context, input) => {
        renames.push(input);
        return Promise.resolve(ok({ changed: true }));
      },
      changeActors: (_context, accountIds) =>
        Promise.resolve(
          ok(accountIds.map((accountId) => ({ accountId, displayName: 'Admin One' }))),
        ),
      describeActor: () => Promise.resolve(ok({ timezone: ownZone.value })),
    };
    const ownZone = { value: null as string | null };
    const addresses = new InMemoryAddresses();
    const addressCipher = new ReversibleAddressCipher();
    /** What promotions answers for a group's live segment uses: a count, a refusal, or a throw. */
    const groupUses = { answer: 0 as number | 'refused' | 'throws', asked: [] as string[] };
    const usageRegistry = new CustomerGroupUsageRegistry();
    usageRegistry.register({
      liveUsesOf: (_context, groupId) => {
        groupUses.asked.push(groupId);
        if (groupUses.answer === 'throws') return Promise.reject(new Error('down'));
        return Promise.resolve(
          groupUses.answer === 'refused' ? err({ code: 'access.denied' }) : ok(groupUses.answer),
        );
      },
    });
    const reviewsCheck = new CustomerReviewEventsCheck(gate);
    /** Whether the review-events probe answers as the gate does, or cannot answer. */
    const probeState = { unavailable: false };
    const probe: CustomerManagementDependencies['reviewEventsCheck'] = {
      execute: (context, input) =>
        probeState.unavailable
          ? Promise.resolve(err({ code: 'access.unavailable' }))
          : reviewsCheck.execute(context, input),
    };
    const consentCheck = new CustomerConsentEventsCheck(gate);
    /** Whether the consent-events probe answers as the gate does, or cannot answer. */
    const consentProbeState = { unavailable: false };
    const consentProbe: CustomerManagementDependencies['consentEventsCheck'] = {
      execute: (context, input) =>
        consentProbeState.unavailable
          ? Promise.resolve(err({ code: 'access.unavailable' }))
          : consentCheck.execute(context, input),
    };
    const standing = new FakeStandingPeers('AUD');
    const deps: CustomerManagementDependencies = {
      standing,
      groupUsage: usageRegistry,
      addresses,
      addressCipher,
      unitOfWork,
      groups,
      notes,
      noteCipher,
      timeline,
      listReader,
      audit,
      clock,
      ids,
      stepUp: consumer,
      sheetWriter,
      identity,
      dayZone: new ActorOrMarketDayZone(markets, identity),
      reviewEventsCheck: probe,
      consentEventsCheck: consentProbe,
      adminLimits: new MemoryAdminActionLimits(markets, clock),
      securityEvents: new RecordingSecurityEvents(),
    };
    const admin = (keys: readonly string[], inMarket: MarketContext = market) => {
      const accountId = ids.next<'Account'>();
      held.set(accountId, keys);
      return {
        accountId,
        context: testCallContext(
          inMarket,
          testAuthenticatedActor(inMarket, {
            population: 'admin',
            accountId,
            sessionId: ids.next<'Session'>(),
            sellerId: null,
          }),
        ),
      };
    };
    return {
      deps,
      standing,
      probeState,
      consentProbeState,
      groupUses,
      addresses,
      addressCipher,
      listAddresses: new AdminCustomerAddresses(gate, deps),
      revealAddress: new AdminCustomerAddressReveal(gate, deps),
      ownZone,
      audits,
      listReader,
      groups,
      notes,
      noteCipher,
      timeline,
      stepUp,
      renames,
      admin,
      system: testCallContext(market, 'system'),
      create: new AdminCustomerGroupCreate(gate, deps),
      update: new AdminCustomerGroupUpdate(gate, deps),
      preview: new AdminCustomerGroupPreview(gate, deps),
      view: new AdminCustomerGroupView(gate, deps),
      list: new AdminCustomerGroupsList(gate, deps),
      add: new AdminCustomerGroupMembersAdd(gate, deps),
      remove: new AdminCustomerGroupMembersRemove(gate, deps),
      membership: new ReadCustomerGroupMembership(gate, deps),
      addNote: new AdminCustomerNoteAdd(gate, deps),
      listNotes: new AdminCustomerNotesList(gate, deps),
      readTimeline: new AdminCustomerTimeline(gate, deps),
      exportTimeline: new AdminCustomerTimelineExport(gate, deps),
      rename: new AdminCustomerRename(gate, deps),
    };
  }

  const failure = (result: Result<unknown, { code: string }>) =>
    result.ok ? 'ok' : result.error.code;

  async function collect(chunks: AsyncIterable<string | Uint8Array>): Promise<string> {
    let text = '';
    for await (const chunk of chunks) {
      text += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk);
    }
    return text;
  }

  describe('groups with conditions (marketing plan PR 5.2)', () => {
    const NEWCOMER = { orders: { max: 0 } };
    const LEAVING = { lastOrder: { olderThanDays: 60 } };
    const people = (t: ReturnType<typeof setup>) => {
      const newcomer = row();
      const regular = row({ orderCount: 4, lastOrderAt: NOW.subtract({ hours: 24 * 3 }) });
      const leaving = row({ orderCount: 2, lastOrderAt: NOW.subtract({ hours: 24 * 90 }) });
      const disabled = row({ status: 'disabled' });
      t.listReader.add(market, newcomer, regular, leaving, disabled);
      return { newcomer, regular, leaving, disabled };
    };

    it('counts who meets the conditions before saving, and writes nothing', async () => {
      const t = setup();
      people(t);
      const manager = t.admin([VIEW, MANAGE]);
      expect(await t.preview.execute(manager.context, { rule: NEWCOMER })).toEqual(
        ok({ count: 1 }),
      );
      expect(t.groups.groups.size).toBe(0);
      expect(t.audits).toEqual([]);
      const viewer = t.admin([VIEW]);
      expect(failure(await t.preview.execute(viewer.context, { rule: NEWCOMER }))).toBe(
        'access.denied',
      );
      expect(await t.preview.execute(manager.context, { rule: {} })).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'rule', code: 'required' }] }),
      );
    });

    it('makes a group whose members follow its conditions', async () => {
      const t = setup();
      const { newcomer, regular, disabled } = people(t);
      const manager = t.admin([VIEW, MANAGE]);
      const made = await t.create.execute(manager.context, {
        name: 'Newcomers',
        kind: 'rule',
        rule: NEWCOMER,
      });
      if (!made.ok) throw new Error('refused');
      expect(made.value).toMatchObject({
        kind: 'rule',
        memberCount: 1,
        rule: { v: 1, orders: { min: null, max: 0 }, lastOrder: null },
      });
      expect(t.audits[0]).toMatchObject({
        action: 'customers.customer-group.created',
        after: { kind: 'rule', ordersMin: null, ordersMax: 0, categoryIds: [] },
      });
      const { groupId } = made.value;
      const member = (accountId: string) => t.membership.execute(t.system, { groupId, accountId });
      expect(await member(newcomer.accountId)).toEqual(ok({ member: true, kind: 'rule' }));
      expect(await member(regular.accountId)).toEqual(ok({ member: false, kind: 'rule' }));
      expect(await member(disabled.accountId)).toEqual(ok({ member: false, kind: 'rule' }));
      // The first order takes the customer out at once; nobody edits a list.
      t.listReader.rowsOf.set(market.marketId, [{ ...newcomer, orderCount: 1, lastOrderAt: NOW }]);
      expect(await member(newcomer.accountId)).toEqual(ok({ member: false, kind: 'rule' }));
      // Only the Groups page asks for the count; a picker needs the name.
      const named = await t.list.execute(manager.context, {});
      expect(named.ok && named.value.items[0]!.memberCount).toBeNull();
      expect(failure(await t.list.execute(manager.context, { counts: 'all' }))).toBe(
        'validation.failed',
      );
      const listed = await t.list.execute(manager.context, { counts: 'live' });
      expect(listed.ok && listed.value.items[0]!.memberCount).toBe(0);
    });

    it('takes no member by hand, and keeps its kind', async () => {
      const t = setup();
      const { regular } = people(t);
      const manager = t.admin([VIEW, MANAGE]);
      const rule = await t.create.execute(manager.context, {
        name: 'Newcomers',
        kind: 'rule',
        rule: NEWCOMER,
      });
      const manual = await t.create.execute(manager.context, { name: 'By hand' });
      if (!rule.ok || !manual.ok) throw new Error('refused');
      const change = { groupId: rule.value.groupId, ids: [regular.accountId] };
      expect(failure(await t.add.execute(manager.context, change))).toBe(
        'customers.group-has-rule',
      );
      expect(failure(await t.remove.execute(manager.context, change))).toBe(
        'customers.group-has-rule',
      );
      const conflict = err({
        code: 'validation.failed',
        fields: [{ path: 'rule', code: 'conflict' }],
      });
      expect(
        await t.update.execute(manager.context, {
          groupId: manual.value.groupId,
          expectedVersion: 1,
          rule: NEWCOMER,
        }),
      ).toEqual(conflict);
      expect(await t.create.execute(manager.context, { name: 'X', rule: NEWCOMER })).toEqual(
        conflict,
      );
      expect(failure(await t.create.execute(manager.context, { name: 'X', kind: 'rule' }))).toBe(
        'validation.failed',
      );
      expect(failure(await t.create.execute(manager.context, { name: 'X', kind: 'smart' }))).toBe(
        'validation.failed',
      );
    });

    it('changes the conditions under the version, says who still uses the group, and audits both', async () => {
      const t = setup();
      people(t);
      t.groupUses.answer = 1;
      const manager = t.admin([VIEW, MANAGE]);
      const made = await t.create.execute(manager.context, {
        name: 'Target',
        kind: 'rule',
        rule: NEWCOMER,
      });
      if (!made.ok) throw new Error('refused');
      const { groupId } = made.value;
      expect(await t.preview.execute(manager.context, { groupId, rule: LEAVING })).toEqual(
        ok({ count: 1, liveSegmentUse: 'some' }),
      );
      const change = { groupId, expectedVersion: 1, rule: LEAVING };
      expect(await t.update.execute(manager.context, change)).toMatchObject(
        ok({ version: 2, memberCount: 1, liveSegmentUse: 'some' }),
      );
      expect(failure(await t.update.execute(manager.context, change))).toBe('customers.conflict');
      // Every rule stays readable under the version that set it, areas included.
      expect(t.groups.rules.map(({ version, rule }) => [version, rule.orders?.max])).toEqual([
        [1, 0],
        [2, undefined],
      ]);
      expect(t.audits.at(-1)).toMatchObject({
        action: 'customers.customer-group.changed',
        before: { ordersMax: 0, lastOrderOlderThanDays: null },
        after: {
          ruleChanged: true,
          ordersMax: null,
          lastOrderOlderThanDays: 60,
          liveSegmentUse: 'some',
        },
      });
      // The same conditions again: nothing changes, nothing is written.
      const rows = t.audits.length;
      expect(
        await t.update.execute(manager.context, { groupId, expectedVersion: 2, rule: LEAVING }),
      ).toMatchObject(ok({ version: 2 }));
      expect(t.audits).toHaveLength(rows);
      // Archived: nobody is a member, whoever meets the conditions.
      await t.update.execute(manager.context, { groupId, expectedVersion: 2, archived: true });
      const { leaving } = { leaving: t.listReader.rowsOf.get(market.marketId)![2]! };
      expect(
        await t.membership.execute(t.system, { groupId, accountId: leaving.accountId }),
      ).toEqual(ok({ member: false, kind: 'rule' }));
    });

    it('answers a saved group without its count when the count breaks', async () => {
      const t = setup();
      const manager = t.admin([VIEW, MANAGE]);
      t.groups.countMatching = () => Promise.reject(new Error('timeout'));
      expect(
        await t.create.execute(manager.context, { name: 'Leaving', kind: 'rule', rule: LEAVING }),
      ).toMatchObject(ok({ version: 1, name: 'Leaving', memberCount: null }));
      expect(t.groups.rules).toHaveLength(1);
    });

    it('holds at most 50 of them in a Market', async () => {
      const t = setup();
      const manager = t.admin([VIEW, MANAGE]);
      for (let n = 0; n < 50; n += 1) {
        const made = await t.create.execute(manager.context, {
          name: `Rule ${n}`,
          kind: 'rule',
          rule: NEWCOMER,
        });
        expect(made.ok).toBe(true);
      }
      const more = { name: 'One more', kind: 'rule', rule: NEWCOMER };
      expect(await t.create.execute(manager.context, more)).toEqual(
        err({ code: 'customers.group-limit-reached', max: 50 }),
      );
      expect((await t.create.execute(manager.context, { name: 'By hand' })).ok).toBe(true);
    });
  });

  describe('manual groups', () => {
    it('needs the view and manage keys to change a group, and view to read one', async () => {
      const t = setup();
      const viewer = t.admin([VIEW]);
      const manager = t.admin([VIEW, MANAGE]);
      expect(failure(await t.create.execute(viewer.context, { name: 'VIP' }))).toBe(
        'access.denied',
      );
      const made = await t.create.execute(manager.context, { name: 'VIP' });
      expect(failure(made)).toBe('ok');
      expect(failure(await t.list.execute(viewer.context, {}))).toBe('ok');
      expect(failure(await t.list.execute(t.admin([]).context, {}))).toBe('access.denied');
    });

    it('keeps names unique whatever their case, audits the create, and caps nothing else', async () => {
      const t = setup();
      const manager = t.admin([VIEW, MANAGE]);
      const made = await t.create.execute(manager.context, {
        name: '  Wholesale buyers ',
        description: 'Cafés',
      });
      expect(made.ok && made.value.name).toBe('Wholesale buyers');
      expect(failure(await t.create.execute(manager.context, { name: 'WHOLESALE BUYERS' }))).toBe(
        'customers.group-name-taken',
      );
      expect(failure(await t.create.execute(manager.context, { name: 'x‮y' }))).toBe(
        'validation.failed',
      );
      expect(failure(await t.create.execute(manager.context, { name: 'a', extra: 1 }))).toBe(
        'validation.failed',
      );
      expect(t.audits.map((entry) => entry.action)).toEqual(['customers.customer-group.created']);
      expect(JSON.stringify(t.audits)).not.toContain('Wholesale');
    });

    it('renames and archives under the version read; a stale version is a conflict', async () => {
      const t = setup();
      const manager = t.admin([VIEW, MANAGE]);
      const made = await t.create.execute(manager.context, { name: 'VIP' });
      if (!made.ok) throw new Error('create failed');
      const groupId = made.value.groupId;
      const renamed = await t.update.execute(manager.context, {
        groupId,
        expectedVersion: 1,
        name: 'Gold',
      });
      expect(renamed.ok && [renamed.value.name, renamed.value.version]).toEqual(['Gold', 2]);
      expect(
        failure(
          await t.update.execute(manager.context, { groupId, expectedVersion: 1, name: 'X' }),
        ),
      ).toBe('customers.conflict');
      const archived = await t.update.execute(manager.context, {
        groupId,
        expectedVersion: 2,
        archived: true,
      });
      expect(archived.ok && archived.value.archived).toBe(true);
    });

    it('warns on an archive while a live promotion names the group, and audits the answer (phase 2b)', async () => {
      const t = setup();
      const manager = t.admin([VIEW, MANAGE]);
      const archiveAnswer = async (answer: number | 'refused' | 'throws') => {
        t.groupUses.answer = answer;
        const made = await t.create.execute(manager.context, { name: `G ${String(answer)}` });
        if (!made.ok) throw new Error('create failed');
        const archived = await t.update.execute(manager.context, {
          groupId: made.value.groupId,
          expectedVersion: 1,
          archived: true,
        });
        if (!archived.ok) throw new Error('archive failed');
        return archived.value.liveSegmentUse;
      };
      expect(await archiveAnswer(2)).toBe('some');
      expect(await archiveAnswer(0)).toBe('none');
      expect(await archiveAnswer('refused')).toBe('unknown');
      expect(await archiveAnswer('throws')).toBe('unknown');
      const changed = t.audits.filter((e) => e.action === 'customers.customer-group.changed');
      expect(changed.map((e) => (e.after as { liveSegmentUse: string }).liveSegmentUse)).toEqual([
        'some',
        'none',
        'unknown',
        'unknown',
      ]);
      // A rename asks nothing and records `not-checked`.
      const made = await t.create.execute(manager.context, { name: 'Plain' });
      if (!made.ok) throw new Error('create failed');
      const asked = t.groupUses.asked.length;
      const renamed = await t.update.execute(manager.context, {
        groupId: made.value.groupId,
        expectedVersion: 1,
        name: 'Plainer',
      });
      expect(renamed.ok && renamed.value.liveSegmentUse).toBeUndefined();
      expect(t.groupUses.asked).toHaveLength(asked);
      expect(t.audits.at(-1)?.after).toMatchObject({ liveSegmentUse: 'not-checked' });
    });

    it('answers unknown, never none, while no module has registered a usage source', async () => {
      const registry = new CustomerGroupUsageRegistry();
      const t = setup();
      const answer = await registry.liveUsesOf(t.system, 'g');
      expect(answer.ok).toBe(false);
      registry.register({ liveUsesOf: () => Promise.resolve(ok(0)) });
      expect(() => registry.register({ liveUsesOf: () => Promise.resolve(ok(0)) })).toThrow();
    });

    it('adds only the customers with credit when the credit filter picks them', async () => {
      const t = setup();
      const manager = t.admin([VIEW, MANAGE]);
      const [rich, poor] = [row(), row()];
      t.listReader.add(market, rich, poor);
      t.standing.credits.set(`${market.marketId}:${rich.accountId}`, 500n);
      const made = await t.create.execute(manager.context, { name: 'Credit' });
      if (!made.ok) throw new Error('create failed');
      const { groupId } = made.value;
      const picked = { groupId, filters: { credit: true } };
      const added = await t.add.execute(manager.context, picked);
      expect(added.ok && added.value).toEqual({ changed: 1, requested: 1 });
      const [listed] = await t.listReader.rowsByIds(market, [rich.accountId]);
      expect(listed!.groups.map((group) => group.name)).toEqual(['Credit']);
      // Without wallet's key the change is refused whole, not applied to everyone.
      t.standing.refuse.credit = 'access.denied';
      expect(await t.remove.execute(manager.context, picked)).toMatchObject({
        error: { code: 'access.denied' },
      });
      const viewed = await t.view.execute(manager.context, { groupId });
      expect(viewed.ok && viewed.value.memberCount).toBe(1);
    });

    it('adds and removes members by ids, skipping ids that are no customer of the Market', async () => {
      const t = setup();
      const manager = t.admin([VIEW, MANAGE]);
      const a = row();
      const b = row();
      const foreign = row();
      t.listReader.add(market, a, b);
      t.listReader.add(otherMarket, foreign);
      const made = await t.create.execute(manager.context, { name: 'VIP' });
      if (!made.ok) throw new Error('create failed');
      const groupId = made.value.groupId;
      const added = await t.add.execute(manager.context, {
        groupId,
        ids: [a.accountId, b.accountId, foreign.accountId],
      });
      expect(added.ok && added.value).toEqual({ changed: 2, requested: 3 });
      const again = await t.add.execute(manager.context, { groupId, ids: [a.accountId] });
      expect(again.ok && again.value.changed).toBe(0);
      const viewed = await t.view.execute(manager.context, { groupId });
      expect(viewed.ok && viewed.value.memberCount).toBe(2);
      // The list rows carry the group (the `groups` column and the `group` filter).
      const [listed] = await t.listReader.rowsByIds(market, [a.accountId]);
      expect(listed!.groups.map((group) => group.name)).toEqual(['VIP']);
      const removed = await t.remove.execute(manager.context, { groupId, ids: [a.accountId] });
      expect(removed.ok && removed.value.changed).toBe(1);
      expect(
        t.audits.filter((e) => e.action === 'customers.customer-group.members-changed'),
      ).toHaveLength(2);
      const kinds = [...t.timeline.entries.values()].flat().map((entry) => entry.kind);
      expect(kinds.sort()).toEqual(['group-added', 'group-added', 'group-removed']);
      expect(t.timeline.entries.has(`${otherMarket.marketId}:${foreign.accountId}`)).toBe(false);
    });

    it('adds every customer that matches the filters, and refuses ids with filters', async () => {
      const t = setup();
      const manager = t.admin([VIEW, MANAGE]);
      t.listReader.add(market, row({ status: 'disabled' }), row(), row());
      const made = await t.create.execute(manager.context, { name: 'Lapsed' });
      if (!made.ok) throw new Error('create failed');
      const groupId = made.value.groupId;
      const added = await t.add.execute(manager.context, {
        groupId,
        view: 'all',
        filters: { status: 'active' },
      });
      expect(added.ok && added.value).toEqual({ changed: 2, requested: 2 });
      expect(
        failure(await t.add.execute(manager.context, { groupId, ids: [ids.next()], view: 'all' })),
      ).toBe('validation.failed');
    });

    it('refuses new members for an archived group and another Market’s group', async () => {
      const t = setup();
      const manager = t.admin([VIEW, MANAGE]);
      const customer = row();
      t.listReader.add(market, customer);
      const made = await t.create.execute(manager.context, { name: 'Old' });
      if (!made.ok) throw new Error('create failed');
      const groupId = made.value.groupId;
      await t.update.execute(manager.context, { groupId, expectedVersion: 1, archived: true });
      expect(
        failure(await t.add.execute(manager.context, { groupId, ids: [customer.accountId] })),
      ).toBe('customers.group-archived');
      const elsewhere = t.admin([VIEW, MANAGE], otherMarket);
      expect(failure(await t.view.execute(elsewhere.context, { groupId }))).toBe(
        'customers.group-not-found',
      );
    });

    it('answers membership to the system actor only; an archived group has no members', async () => {
      const t = setup();
      const manager = t.admin([VIEW, MANAGE]);
      const customer = row();
      t.listReader.add(market, customer);
      const made = await t.create.execute(manager.context, { name: 'VIP' });
      if (!made.ok) throw new Error('create failed');
      const groupId = made.value.groupId;
      await t.add.execute(manager.context, { groupId, ids: [customer.accountId] });
      const ask = (context: CallContext) =>
        t.membership.execute(context, { groupId, accountId: customer.accountId });
      const yes = await ask(t.system);
      expect(yes.ok && yes.value.member).toBe(true);
      expect(failure(await ask(manager.context))).toBe('access.denied');
      await t.update.execute(manager.context, { groupId, expectedVersion: 1, archived: true });
      const archived = await ask(t.system);
      expect(archived.ok && archived.value.member).toBe(false);
      expect(
        failure(
          await t.membership.execute(t.system, {
            groupId: ids.next(),
            accountId: customer.accountId,
          }),
        ),
      ).toBe('customers.group-not-found');
      expect(failure(await t.membership.execute(t.system, { groupId: 'x', accountId: 'y' }))).toBe(
        'validation.failed',
      );
    });
  });

  describe('limits and failure paths', () => {
    it('refuses more than 1,000 ids, and a name taken on a rename', async () => {
      const t = setup();
      const manager = t.admin([VIEW, MANAGE]);
      const one = await t.create.execute(manager.context, { name: 'One' });
      const two = await t.create.execute(manager.context, { name: 'Two' });
      if (!one.ok || !two.ok) throw new Error('create failed');
      const many = Array.from({ length: 1001 }, () => ids.next<'Account'>());
      const tooMany = await t.add.execute(manager.context, {
        groupId: one.value.groupId,
        ids: many,
      });
      expect(tooMany.ok ? 'ok' : tooMany.error).toEqual({ code: 'batch.too-large', max: 1000 });
      expect(
        failure(
          await t.update.execute(manager.context, {
            groupId: two.value.groupId,
            expectedVersion: 1,
            name: 'one',
          }),
        ),
      ).toBe('customers.group-name-taken');
    });

    it('writes nothing for an update that changes nothing, and lets members leave an archived group', async () => {
      const t = setup();
      const manager = t.admin([VIEW, MANAGE]);
      const customer = row();
      t.listReader.add(market, customer);
      const made = await t.create.execute(manager.context, { name: 'Same' });
      if (!made.ok) throw new Error('create failed');
      const groupId = made.value.groupId;
      await t.add.execute(manager.context, { groupId, ids: [customer.accountId] });
      const before = t.audits.length;
      const same = await t.update.execute(manager.context, {
        groupId,
        expectedVersion: 1,
        name: 'Same',
      });
      expect(same.ok && same.value.version).toBe(1);
      expect(t.audits).toHaveLength(before);
      await t.update.execute(manager.context, { groupId, expectedVersion: 1, archived: true });
      const removed = await t.remove.execute(manager.context, {
        groupId,
        ids: [customer.accountId],
      });
      expect(removed.ok && removed.value.changed).toBe(1);
    });

    it('refuses a day that does not exist, a bad cursor and a limit out of range', async () => {
      const t = setup();
      const viewer = t.admin([VIEW]);
      const customer = row();
      t.listReader.add(market, customer);
      for (const from of ['2026-02-31', '2025-02-29', '2026-13-01', '2026-1-1']) {
        expect(
          failure(
            await t.readTimeline.execute(viewer.context, {
              accountId: customer.accountId,
              filters: { from },
            }),
          ),
        ).toBe('validation.failed');
      }
      expect(
        failure(
          await t.readTimeline.execute(viewer.context, {
            accountId: customer.accountId,
            filters: { from: '2028-02-29' },
          }),
        ),
      ).toBe('ok');
      expect(
        failure(
          await t.listNotes.execute(viewer.context, { accountId: customer.accountId, cursor: 'x' }),
        ),
      ).toBe('validation.failed');
      expect(
        failure(
          await t.listNotes.execute(viewer.context, { accountId: customer.accountId, limit: 101 }),
        ),
      ).toBe('validation.failed');
    });

    it('exports the timeline as XLSX', async () => {
      const t = setup();
      const exporter = t.admin([VIEW, EXPORT]);
      const customer = row();
      t.listReader.add(market, customer);
      const file = await t.exportTimeline.execute(exporter.context, {
        accountId: customer.accountId,
        format: 'xlsx',
      });
      expect(file.ok && file.value.filename).toMatch(/\.xlsx$/);
    });
  });

  describe('notes', () => {
    it('seals the text, pages newest first, and audits only id and length', async () => {
      const t = setup();
      const writer = t.admin([VIEW, NOTES]);
      const reader = t.admin([VIEW]);
      const customer = row();
      t.listReader.add(market, customer);
      expect(
        failure(
          await t.addNote.execute(reader.context, { accountId: customer.accountId, body: 'x' }),
        ),
      ).toBe('access.denied');
      for (const body of ['first', 'second', 'third']) {
        clock.advance(Temporal.Duration.from({ seconds: 1 }));
        const added = await t.addNote.execute(writer.context, {
          accountId: customer.accountId,
          body,
        });
        expect(added.ok && added.value.byYou).toBe(true);
      }
      const stored = [...t.notes.notes.values()].flat();
      expect(stored.every((note) => !note.bodySealed.includes('first'))).toBe(true);
      const page = await t.listNotes.execute(reader.context, {
        accountId: customer.accountId,
        limit: 2,
      });
      if (!page.ok) throw new Error('list failed');
      expect(page.value.items.map((note) => note.body)).toEqual(['third', 'second']);
      expect(page.value.total).toBe(3);
      expect(page.value.items[0]!.authorName).toBe('Admin One');
      const next = await t.listNotes.execute(reader.context, {
        accountId: customer.accountId,
        cursor: page.value.nextCursor,
      });
      expect(next.ok && next.value.items.map((note) => note.body)).toEqual(['first']);
      expect(next.ok && next.value.nextCursor).toBeNull();
      const noted = t.audits.filter((entry) => entry.action === 'customers.customer-note.added');
      expect(noted).toHaveLength(3);
      expect(JSON.stringify(t.audits)).not.toContain('second');
    });

    it('shows a note without its text once the key is destroyed, and refuses new notes', async () => {
      const t = setup();
      const writer = t.admin([VIEW, NOTES]);
      const customer = row();
      t.listReader.add(market, customer);
      await t.addNote.execute(writer.context, { accountId: customer.accountId, body: 'call back' });
      t.noteCipher.destroy(market, customer.accountId);
      const page = await t.listNotes.execute(writer.context, { accountId: customer.accountId });
      expect(page.ok && page.value.items.map((note) => note.body)).toEqual([null]);
      expect(
        failure(
          await t.addNote.execute(writer.context, { accountId: customer.accountId, body: 'x' }),
        ),
      ).toBe('customers.customer-not-found');
    });

    it('treats another Market’s customer as not found', async () => {
      const t = setup();
      const writer = t.admin([VIEW, NOTES]);
      const foreign = row();
      t.listReader.add(otherMarket, foreign);
      // Only the foreign customer holds a key (in its own Market): the key is never touched here.
      t.noteCipher.keyed = new Set([`${otherMarket.marketId}:${foreign.accountId}`]);
      expect(
        failure(await t.addNote.execute(writer.context, { accountId: ids.next(), body: 'x' })),
      ).toBe('customers.customer-not-found');
      expect(
        failure(
          await t.addNote.execute(writer.context, { accountId: foreign.accountId, body: 'x' }),
        ),
      ).toBe('customers.customer-not-found');
      expect(
        failure(await t.listNotes.execute(writer.context, { accountId: foreign.accountId })),
      ).toBe('customers.customer-not-found');
    });
  });

  describe('activity timeline', () => {
    async function withEntries() {
      const t = setup();
      const customer = row();
      t.listReader.add(market, customer);
      const at = (days: number) => NOW.subtract({ hours: 24 * days });
      const entry = (kind: 'signed-up' | 'order-paid' | 'note-added', days: number) => ({
        id: ids.next<'CustomerTimelineEntry'>(),
        accountId: customer.accountId,
        occurredAt: at(days),
        kind,
        ref: kind === 'order-paid' ? { type: 'order' as const, id: ids.next() } : null,
        actorAccountId: null,
        detail: null,
        sourceEventId: kind === 'note-added' ? null : ids.next(),
      });
      await t.timeline.recordMany(
        market,
        [
          entry('signed-up', 30),
          entry('order-paid', 10),
          entry('order-paid', 2),
          entry('note-added', 1),
        ],
        NOW,
      );
      return { t, customer };
    }

    it('filters by category and date, pages with a total, and audits the page open', async () => {
      const { t, customer } = await withEntries();
      const viewer = t.admin([VIEW]);
      const all = await t.readTimeline.execute(viewer.context, { accountId: customer.accountId });
      expect(all.ok && all.value.items.map((item) => item.kind)).toEqual([
        'note-added',
        'order-paid',
        'order-paid',
        'signed-up',
      ]);
      const orders = await t.readTimeline.execute(viewer.context, {
        accountId: customer.accountId,
        filters: {
          category: 'orders',
          from: NOW.subtract({ hours: 24 * 5 })
            .toString()
            .slice(0, 10),
        },
      });
      expect(orders.ok && orders.value.items.map((item) => item.kind)).toEqual(['order-paid']);
      const paged = await t.readTimeline.execute(viewer.context, {
        accountId: customer.accountId,
        pageSize: 2,
        direction: 'asc',
      });
      expect(paged.ok && paged.value.items.map((item) => item.kind)).toEqual([
        'signed-up',
        'order-paid',
      ]);
      expect(
        failure(
          await t.readTimeline.execute(viewer.context, {
            accountId: customer.accountId,
            filters: { kinds: ['nope'] },
          }),
        ),
      ).toBe('validation.failed');
      const opened = t.audits.filter((entry) => entry.action === 'customers.customer-page.opened');
      expect(opened).toHaveLength(3);
    });

    it('shows the review kinds only with reviews’ own key, filtered in the query (L1)', async () => {
      const { t, customer } = await withEntries();
      const review = (kind: 'review-published' | 'review-hidden', days: number) => ({
        id: ids.next<'CustomerTimelineEntry'>(),
        accountId: customer.accountId,
        occurredAt: NOW.subtract({ hours: 24 * days }),
        kind,
        ref: null,
        actorAccountId: null,
        detail: null,
        sourceEventId: ids.next(),
      });
      await t.timeline.recordMany(
        market,
        [review('review-published', 3), review('review-hidden', 0.5)],
        NOW,
      );
      const viewer = t.admin([VIEW]);
      const both = t.admin([VIEW, REVIEWS]);
      const read = async (who: { context: CallContext }, extra: Record<string, unknown> = {}) => {
        const page = await t.readTimeline.execute(who.context, {
          accountId: customer.accountId,
          ...extra,
        });
        if (!page.ok) throw new Error(page.error.code);
        return { kinds: page.value.items.map((item) => item.kind), total: page.value.total };
      };
      // Without the key: not on any page, not in the total, so the pages agree with it.
      expect(await read(viewer)).toEqual({
        kinds: ['note-added', 'order-paid', 'order-paid', 'signed-up'],
        total: 4,
      });
      const first = await read(viewer, { pageSize: 2 });
      expect(first).toEqual({ kinds: ['note-added', 'order-paid'], total: 4 });
      const second = await read(viewer, { pageSize: 2, page: 2 });
      expect(second.kinds).toEqual(['order-paid', 'signed-up']);
      // The category or the kinds alone: an empty list, not an error.
      expect(await read(viewer, { filters: { category: 'reviews' } })).toEqual({
        kinds: [],
        total: 0,
      });
      expect(await read(viewer, { filters: { kinds: ['review-hidden', 'signed-up'] } })).toEqual({
        kinds: ['signed-up'],
        total: 1,
      });
      // With it: every kind, and the category.
      expect(await read(both, { pageSize: 5 })).toEqual({
        kinds: ['review-hidden', 'note-added', 'order-paid', 'review-published', 'order-paid'],
        total: 6,
      });
      expect((await read(both, { filters: { category: 'reviews' } })).total).toBe(2);
      // A check the gate cannot answer is no page at all.
      t.probeState.unavailable = true;
      expect(
        failure(await t.readTimeline.execute(both.context, { accountId: customer.accountId })),
      ).toBe('access.unavailable');
      t.probeState.unavailable = false;

      // The export: the same rule on the same query.
      const exporter = t.admin([VIEW, EXPORT]);
      const reviewer = t.admin([VIEW, EXPORT, REVIEWS]);
      const lines = async (who: { context: CallContext }) => {
        const file = await t.exportTimeline.execute(who.context, {
          accountId: customer.accountId,
        });
        if (!file.ok) throw new Error(file.error.code);
        return (await collect(file.value.chunks)).split('\r\n').filter((line) => line !== '');
      };
      const plain = await lines(exporter);
      expect(plain).toHaveLength(5);
      expect(plain.join('\n')).not.toContain('review-');
      expect(await lines(reviewer)).toHaveLength(7);
      const none = await t.exportTimeline.execute(exporter.context, {
        accountId: customer.accountId,
        filters: { category: 'reviews' },
      });
      if (!none.ok) throw new Error(none.error.code);
      expect((await collect(none.value.chunks)).split('\r\n').filter((l) => l !== '')).toHaveLength(
        1,
      );
    });

    it('shows the consent kind only with legal’s consent key, filtered in the query (part 4)', async () => {
      const { t, customer } = await withEntries();
      const consent = (days: number) => ({
        id: ids.next<'CustomerTimelineEntry'>(),
        accountId: customer.accountId,
        occurredAt: NOW.subtract({ hours: 24 * days }),
        kind: 'consent-changed' as const,
        ref: null,
        actorAccountId: null,
        detail: 'email',
        sourceEventId: ids.next(),
      });
      await t.timeline.recordMany(market, [consent(20), consent(0.5)], NOW);
      const read = async (who: { context: CallContext }, extra: Record<string, unknown> = {}) => {
        const page = await t.readTimeline.execute(who.context, {
          accountId: customer.accountId,
          ...extra,
        });
        if (!page.ok) throw new Error(page.error.code);
        return {
          rows: page.value.items.map((item) => [item.kind, item.category, item.detail]),
          total: page.value.total,
        };
      };
      // Without legal's key: not on the page, not in the total (the count would tell the value),
      // and a filter on the kind alone is an empty list.
      const viewer = t.admin([VIEW]);
      expect((await read(viewer)).total).toBe(4);
      expect(await read(viewer, { filters: { kinds: ['consent-changed'] } })).toEqual({
        rows: [],
        total: 0,
      });
      expect((await read(viewer, { filters: { category: 'account' } })).rows).toEqual([
        ['signed-up', 'account', null],
      ]);
      // With it: the channel as the detail, in the account category; never a value.
      const legal = t.admin([VIEW, CONSENT]);
      expect(await read(legal, { filters: { category: 'account' } })).toEqual({
        rows: [
          ['consent-changed', 'account', 'email'],
          ['consent-changed', 'account', 'email'],
          ['signed-up', 'account', null],
        ],
        total: 3,
      });
      // The review key does not open the consent kind, nor the other way round.
      const reviewer = t.admin([VIEW, REVIEWS]);
      expect((await read(reviewer, { filters: { kinds: ['consent-changed'] } })).total).toBe(0);
      // A check the gate cannot answer is no page at all.
      t.consentProbeState.unavailable = true;
      expect(
        failure(await t.readTimeline.execute(legal.context, { accountId: customer.accountId })),
      ).toBe('access.unavailable');
      t.consentProbeState.unavailable = false;

      // The export: the same rule on the same query.
      const lines = async (keys: readonly string[]) => {
        const file = await t.exportTimeline.execute(t.admin(keys).context, {
          accountId: customer.accountId,
        });
        if (!file.ok) throw new Error(file.error.code);
        return (await collect(file.value.chunks)).split('\r\n').filter((line) => line !== '');
      };
      const plain = await lines([VIEW, EXPORT]);
      expect(plain).toHaveLength(5);
      expect(plain.join('\n')).not.toContain('consent-changed');
      expect(await lines([VIEW, EXPORT, CONSENT])).toHaveLength(7);
    });

    it('reads the from and to days in the Market’s zone, or in the admin’s own (ADR-0005)', async () => {
      const t = setup();
      const viewer = t.admin([VIEW]);
      const customer = row();
      t.listReader.add(market, customer);
      // 14:30Z is already the next day in Brisbane (UTC+10) but not yet in Tokyo (UTC+9).
      const edge = Temporal.Instant.from('2026-11-01T14:30:00Z');
      await t.timeline.record(
        market,
        {
          id: ids.next<'CustomerTimelineEntry'>(),
          accountId: customer.accountId,
          occurredAt: edge,
          kind: 'signed-up',
          ref: null,
          actorAccountId: null,
          detail: null,
          sourceEventId: ids.next(),
        },
        NOW,
      );
      const local = edge.toZonedDateTimeISO(markets.get(market.marketId).timezone).toPlainDate();
      expect(local.toString()).toBe(market.marketId === 'AU' ? '2026-11-02' : '2026-11-01');
      const kinds = async (from: string, to: string) => {
        const read = await t.readTimeline.execute(viewer.context, {
          accountId: customer.accountId,
          filters: { from, to },
        });
        return read.ok ? read.value.items.map((item) => item.kind) : read.error.code;
      };
      expect(await kinds(local.toString(), local.toString())).toEqual(['signed-up']);
      const next = local.add({ days: 1 }).toString();
      expect(await kinds(next, next)).toEqual([]);
      t.ownZone.value = 'UTC';
      expect(await kinds('2026-11-01', '2026-11-01')).toEqual(['signed-up']);
      expect(await kinds('2026-11-02', '2026-11-02')).toEqual([]);
    });

    it('exports behind a fresh step-up and the export key, without names of customers', async () => {
      const { t, customer } = await withEntries();
      const viewer = t.admin([VIEW]);
      const exporter = t.admin([VIEW, EXPORT]);
      expect(
        failure(await t.exportTimeline.execute(viewer.context, { accountId: customer.accountId })),
      ).toBe('access.denied');
      t.stepUp.refuse = 'second-factor.required';
      expect(
        failure(
          await t.exportTimeline.execute(exporter.context, { accountId: customer.accountId }),
        ),
      ).toBe('second-factor.required');
      t.stepUp.refuse = null;
      const file = await t.exportTimeline.execute(exporter.context, {
        accountId: customer.accountId,
      });
      if (!file.ok) throw new Error('export failed');
      expect(file.value.filename).toMatch(/^customer-activity-\d{4}-\d{2}-\d{2}\.csv$/);
      const text = await collect(file.value.chunks);
      expect(text.split('\r\n').filter((line) => line !== '')).toHaveLength(5);
      const exported = t.audits.find(
        (entry) => entry.action === 'customers.customer-timeline.exported',
      );
      expect(exported).toBeDefined();
    });
  });

  describe('addresses (phase 2b)', () => {
    const content = {
      recipientFirstName: 'Aisha',
      recipientLastName: 'Rahman',
      phone: '+61412345678',
      line1: '1 Hidden Street',
      line2: null,
      suburb: 'Sunnybank',
      region: null,
      postcode: code === 'AU' ? '4109' : '1000001',
      deliveryNotes: 'Leave at the side gate',
    };
    async function seeded(t: ReturnType<typeof setup>, inMarket: MarketContext = market) {
      const customer = row();
      t.listReader.add(inMarket, customer);
      const sealed = await t.addressCipher.seal(inMarket, customer.accountId, content);
      if (!sealed.ok) throw new Error('seal failed');
      const addressId = ids.next<'CustomerAddress'>();
      await t.addresses.insert(inMarket, {
        id: addressId,
        accountId: customer.accountId,
        sealed: sealed.value,
        countryCode: code === 'AU' ? 'AU' : 'ZZ',
        isDefault: true,
        createdAt: NOW,
        updatedAt: NOW,
      });
      return { accountId: customer.accountId, addressId };
    }

    it('shows suburb and country only with the view key, and writes no audit row for it', async () => {
      const t = setup();
      const { accountId, addressId } = await seeded(t);
      const listed = await t.listAddresses.execute(t.admin([VIEW]).context, { accountId });
      expect(listed.ok && listed.value.items).toEqual([
        {
          addressId,
          suburb: 'Sunnybank',
          countryCode: code === 'AU' ? 'AU' : 'ZZ',
          isDefault: true,
          createdAt: NOW.toString(),
        },
      ]);
      expect(JSON.stringify(listed)).not.toContain('Hidden');
      expect(failure(await t.listAddresses.execute(t.admin([]).context, { accountId }))).toBe(
        'access.denied',
      );
      t.addressCipher.destroyed.add(accountId);
      const erased = await t.listAddresses.execute(t.admin([VIEW]).context, { accountId });
      expect(erased.ok && erased.value.items[0]?.suburb).toBeNull();
      expect(t.audits).toEqual([]);
    });

    it('reveals one address in full only with the protected key, audited and on the timeline', async () => {
      const t = setup();
      const { accountId, addressId } = await seeded(t);
      const viewer = t.admin([VIEW]);
      expect(failure(await t.revealAddress.execute(viewer.context, { accountId, addressId }))).toBe(
        'access.denied',
      );
      const revealer = t.admin([VIEW, REVEAL]);
      const shown = await t.revealAddress.execute(revealer.context, { accountId, addressId });
      expect(shown.ok && shown.value).toMatchObject({
        addressId,
        line1: '1 Hidden Street',
        deliveryNotes: 'Leave at the side gate',
      });
      expect(t.audits.map((entry) => [entry.action, entry.after])).toEqual([
        ['customers.customer-address.revealed', { addressId }],
      ]);
      expect(JSON.stringify(t.audits)).not.toContain('Hidden');
      const entries = t.timeline.entries.get(`${market.marketId}:${accountId}`) ?? [];
      expect(entries.map((entry) => [entry.kind, entry.actorAccountId, entry.detail])).toEqual([
        ['address-revealed', revealer.accountId, 'address'],
      ]);
    });

    it('treats another customer’s address, another Market’s customer and a bad id as not found', async () => {
      const t = setup();
      const mine = await seeded(t);
      const theirs = await seeded(t);
      const foreign = await seeded(t, otherMarket);
      const revealer = t.admin([VIEW, REVEAL]);
      expect(
        failure(
          await t.revealAddress.execute(revealer.context, {
            accountId: mine.accountId,
            addressId: theirs.addressId,
          }),
        ),
      ).toBe('customers.address-not-found');
      expect(failure(await t.revealAddress.execute(revealer.context, foreign))).toBe(
        'customers.customer-not-found',
      );
      expect(
        failure(
          await t.revealAddress.execute(revealer.context, {
            accountId: mine.accountId,
            addressId: 'nope',
          }),
        ),
      ).toBe('customers.address-not-found');
      expect(
        failure(await t.revealAddress.execute(revealer.context, { ...mine, extra: true })),
      ).toBe('validation.failed');
      t.addressCipher.destroyed.add(mine.accountId);
      expect(failure(await t.revealAddress.execute(revealer.context, mine))).toBe(
        'customers.address-not-found',
      );
      expect(t.audits).toEqual([]);
    });
  });

  describe('rename by an admin', () => {
    it('needs the edit key, goes through identity and lands on the timeline', async () => {
      const t = setup();
      const editor = t.admin([VIEW, EDIT]);
      const viewer = t.admin([VIEW]);
      const customer = row();
      t.listReader.add(market, customer);
      expect(
        failure(
          await t.rename.execute(viewer.context, {
            accountId: customer.accountId,
            displayName: 'A',
          }),
        ),
      ).toBe('access.denied');
      const renamed = await t.rename.execute(editor.context, {
        accountId: customer.accountId,
        displayName: 'Amina Y',
      });
      expect(failure(renamed)).toBe('ok');
      expect(t.renames).toEqual([{ accountId: customer.accountId, displayName: 'Amina Y' }]);
      const kinds = (t.timeline.entries.get(`${market.marketId}:${customer.accountId}`) ?? []).map(
        (entry) => entry.kind,
      );
      expect(kinds).toEqual(['renamed-by-admin']);
      const foreign = row();
      t.listReader.add(otherMarket, foreign);
      expect(
        failure(
          await t.rename.execute(editor.context, {
            accountId: foreign.accountId,
            displayName: 'B',
          }),
        ),
      ).toBe('customers.customer-not-found');
    });
  });
});
