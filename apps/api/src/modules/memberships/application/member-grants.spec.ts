import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { RevertRequest } from '../../../platform/change-review/change-review';
import { MEMBERSHIPS_MEMBER_GRANT_STEP_UP as GRANT } from '../contracts/step-up';
import { MemberMoveApplier } from './member-move-applier';
import { ADMIN, MembersHarness, T0, testId } from '../../../../test/support/members-harness';
import { EvaluateBuyer } from './use-cases/evaluate-buyer.use-case';
import { GrantMember } from './use-cases/grant-member.use-case';
import { ListMemberMoves } from './use-cases/list-member-moves.use-case';
import { MoveMembers } from './use-cases/move-members.use-case';
import { PauseMember } from './use-cases/pause-member.use-case';
import { PreviewMemberMove } from './use-cases/preview-member-move.use-case';
import { UndoMemberMove } from './use-cases/undo-member-move.use-case';
import { ViewMember } from './use-cases/view-member.use-case';

// What an admin does to buyers on plans (build PR 1.2): one grant, a bulk move with its preview and
// its undo, the daily limit and what goes over it, pause and resume, and one member's card.

const OTHER_ADMIN = testId<'Account'>(0xae);
const UNTIL = '2027-03-24';
const REASON = 'Goodwill';

describe.each([['AU'], ['ZZ']] as const)('what an admin does to members in market %s', (code) => {
  let h: MembersHarness;
  beforeEach(async () => {
    h = new MembersHarness(code);
    await h.open();
  });

  const grant = (memberId: string, more: object = {}, context = h.admin()) =>
    new GrantMember(h.gate, h.deps).execute(context, {
      memberId,
      planId: h.planId('gold'),
      until: UNTIL,
      reason: REASON,
      ...more,
    });
  const move = (memberIds: readonly string[], more: object = {}, context = h.admin()) =>
    new MoveMembers(h.gate, h.deps).execute(context, {
      memberIds,
      planId: h.planId('gold'),
      until: UNTIL,
      reason: REASON,
      ...more,
    });
  const preview = (memberIds: readonly string[], more: object = {}) =>
    new PreviewMemberMove(h.gate, h.deps).execute(h.admin(), {
      memberIds,
      planId: h.planId('gold'),
      until: UNTIL,
      ...more,
    });
  const undo = (moveId: string | null) =>
    new UndoMemberMove(h.gate, h.deps).execute(h.admin(), { moveId });
  const pause = (memberId: string, paused: boolean, reason?: string) =>
    new PauseMember(h.gate, h.deps).execute(h.admin(), {
      memberId,
      programId: h.programId(),
      paused,
      ...(reason === undefined ? {} : { reason }),
    });
  const members = (count: number, from = 1) =>
    Promise.all(Array.from({ length: count }, (_, n) => h.member(from + n)));
  const actions = () => h.audit.map((entry) => entry.action).filter((a) => !a.includes('seeded'));
  const moveIdOf = async (memberIds: readonly string[], more: object = {}) => {
    const moved = await move(memberIds, more);
    if (!moved.ok) throw new Error(moved.error.code);
    return moved.value.moveId;
  };

  describe('one grant', () => {
    it('gives the plan to the end of the last day, for a code, and says who did it', async () => {
      const buyer = await h.member(1);
      expect(await grant(buyer)).toEqual(ok({ moveId: null, moved: 1, skipped: 0, request: null }));
      expect(h.levelOf(buyer)).toBe('gold');
      const zone = h.builder.programs.find((p) => p.id === h.programId())!.timeZone;
      const endsAt = Temporal.PlainDate.from(UNTIL).add({ days: 1 }).toZonedDateTime(zone);
      expect(h.members.sources.find((row) => row.memberId === buyer)).toMatchObject({
        kind: 'admin',
        endsAt: endsAt.toInstant(),
        reason: REASON,
        createdBy: ADMIN,
      });
      expect(h.codes).toEqual([GRANT]);
      expect(actions()).toEqual(['memberships.member.granted']);
      expect(JSON.stringify(h.audit)).not.toContain(REASON);
    });

    it('gives it to a customer who is in no program yet, and to nobody unknown', async () => {
      const buyer = h.customer(1);
      expect((await grant(buyer)).ok).toBe(true);
      expect(h.levelOf(buyer)).toBe('gold');
      expect(await grant(testId(0x999))).toEqual(err({ code: 'memberships.not-found' }));
      h.directory = 'denied';
      expect(await grant(h.customer(2))).toEqual(err({ code: 'access.denied' }));
      h.directory = 'unavailable';
      expect(await grant(h.customer(3))).toEqual(err({ code: 'memberships.unavailable' }));
      expect(h.codes).toHaveLength(1);
    });

    it.each([
      ['a day that has passed', { until: '2026-12-23' }, 'until', 'range'],
      ['more than 366 days', { until: '2027-12-27' }, 'until', 'range'],
      ['no calendar day', { until: '2027-02-30' }, 'until', 'format'],
      ['an instant', { until: '2027-02-20T00:00:00Z' }, 'until', 'format'],
      ['no reason', { reason: '  ' }, 'reason', 'value'],
      ['a plan id that is none', { planId: 'gold' }, 'planId', 'format'],
    ])('refuses %s, and spends no code', async (_name, more, path, codeOf) => {
      expect(await grant(await h.member(1), more)).toMatchObject(
        err({ code: 'validation.failed', fields: [{ path, code: codeOf }] }),
      );
      expect(h.codes).toEqual([]);
    });

    it('refuses the plan everyone has, a plan of sellers and a retired plan', async () => {
      const buyer = await h.member(1);
      const refused = err({
        code: 'validation.failed',
        fields: [{ path: 'planId', code: 'not-grantable' }],
      });
      expect(await grant(buyer, { planId: h.planId('bronze') })).toEqual(refused);
      expect(await grant(buyer, { planId: h.planId('pro') })).toEqual(refused);
      const index = h.builder.plans.findIndex((plan) => plan.key === 'gold');
      h.builder.plans[index] = { ...h.builder.plans[index]!, retiredAt: T0 };
      expect(await grant(buyer)).toEqual(refused);
    });

    it('refuses a grant that would add nothing, and does nothing without a code', async () => {
      const buyer = await h.member(1);
      h.hasCode = false;
      expect(await grant(buyer)).toEqual(err({ code: 'second-factor.required', actionKey: GRANT }));
      expect(h.levelOf(buyer)).toBe('bronze');
      expect(h.moves.days.size).toBe(0);
      h.hasCode = true;
      await grant(buyer);
      expect(await grant(buyer)).toMatchObject(
        err({ fields: [{ path: 'planId', code: 'has-as-much' }] }),
      );
    });

    it('answers a conflict when the member changed meanwhile', async () => {
      const buyer = await h.member(1);
      h.members.beforeSave = async () => {
        h.clock.advance(Temporal.Duration.from({ seconds: 1 }));
        await new EvaluateBuyer(h.gate, h.deps).execute(h.system(), { accountId: buyer });
      };
      expect(await grant(buyer)).toEqual(err({ code: 'memberships.conflict' }));
    });
  });

  describe('a bulk move', () => {
    it('says before it what it would do, and writes nothing', async () => {
      const [a, b, c, d] = await members(4);
      await grant(a!, { planId: h.planId('silver') });
      await grant(b!, { until: '2027-02-01' });
      await grant(c!);
      await pause(d!, true, 'Abuse');
      const e = await h.member(5);
      const before = [...h.members.members, ...h.members.sources];
      expect(await preview([a!, b!, c!, d!, e])).toMatchObject(
        ok({
          plan: { key: 'gold' },
          members: 3,
          up: 2,
          down: 0,
          newEnd: 1,
          skipped: { paused: 1, 'has-as-much': 1 },
          limit: { perDay: 20, used: 3 },
          needsReview: false,
        }),
      );
      expect([...h.members.members, ...h.members.sources]).toEqual(before);
      const down = await preview([b!], { planId: h.planId('silver') });
      expect(down).toMatchObject(ok({ down: 1, from: [{ plan: { key: 'gold' }, members: 1 }] }));
    });

    it('moves all it names, skips who has as much, and is one audit row', async () => {
      const buyers = await members(3);
      await grant(buyers[0]!);
      expect(await move(buyers)).toMatchObject(ok({ moved: 2, skipped: 1, request: null }));
      expect(buyers.map(h.levelOf)).toEqual(['gold', 'gold', 'gold']);
      expect(h.audit.at(-1)).toMatchObject({
        action: 'memberships.members.moved',
        after: { members: 2 },
      });
      expect(await move(buyers)).toMatchObject(
        err({ fields: [{ path: 'memberIds', code: 'no-effect' }] }),
      );
    });

    it('refuses none, more than 100 and one that is not a buyer', async () => {
      const ids = Array.from({ length: 101 }, (_, n) => testId(n + 1));
      expect(await move(ids)).toEqual(err({ code: 'batch.too-large', max: 100 }));
      expect(await preview(ids)).toEqual(err({ code: 'batch.too-large', max: 100 }));
      expect(await move([])).toMatchObject(err({ fields: [{ path: 'memberIds' }] }));
      expect(await move([await h.member(1), testId(0x999)])).toEqual(
        err({ code: 'memberships.not-found' }),
      );
    });

    it('is undone at once: grants end, replaced ones come back, changed ones stay', async () => {
      const [a, b, c] = await members(3);
      await grant(a!, { planId: h.planId('silver'), reason: 'First' });
      const moveId = await moveIdOf([a!, b!, c!]);
      await grant(c!, { until: '2027-06-01' });
      expect(await undo(moveId)).toEqual(ok({ undone: 2, left: 1 }));
      expect([a, b, c].map((buyer) => h.levelOf(buyer!))).toEqual(['silver', 'bronze', 'gold']);
      const open = h.members.sources.filter((s) => s.memberId === a && s.ended === null);
      expect(open).toMatchObject([{ kind: 'admin', reason: 'First', startsAt: T0 }]);
      expect(
        h.members.sources.filter((s) => s.ended?.reason === 'undone').map((s) => s.memberId),
      ).toEqual([a, b]);
      expect(await undo(moveId)).toEqual(err({ code: 'memberships.move-undone' }));
      expect(h.audit.at(-1)).toMatchObject({
        action: 'memberships.members.move-undone',
        after: { members: 2, left: 1 },
      });
    });

    it('lets a level by orders show again after an undo', async () => {
      const buyer = await h.member(1);
      const moveId = await moveIdOf([buyer]);
      h.ledger.buy(T0, 250 * h.unit);
      h.clock.advance(Temporal.Duration.from({ hours: 1 }));
      await undo(moveId);
      expect(h.levelOf(buyer)).toBe('silver');
    });

    it('lists the newest moves, and undoes none of another Market', async () => {
      const moveId = await moveIdOf(await members(2));
      const list = () => new ListMemberMoves(h.gate, h.deps).execute(h.admin(), {});
      expect(await list()).toMatchObject(
        ok([{ id: moveId, members: 2, plan: { key: 'gold' }, undone: null }]),
      );
      const elsewhere = new MembersHarness(code === 'AU' ? 'ZZ' : 'AU');
      const answer = await new UndoMemberMove(h.gate, {
        ...elsewhere.deps,
        moves: h.moves,
      }).execute(elsewhere.admin(), { moveId });
      expect(answer).toEqual(err({ code: 'memberships.not-found' }));
      await undo(moveId);
      expect(await list()).toMatchObject(ok([{ undone: { by: ADMIN } }]));
    });
  });

  describe('the daily limit', () => {
    const over = async () => {
      await move(await members(19));
      const buyers = await members(2, 40);
      return { buyers, answer: await move(buyers) };
    };
    const request = (): RevertRequest => ({
      requestId: testId<'SystemRequest'>(0x5e),
      subjectRef: h.proposed[0]!.subjectRef,
      before: h.proposed[0]!.before,
      after: h.proposed[0]!.after,
    });
    const applier = () => new MemberMoveApplier(h.deps);

    it('counts single grants and moves together, for each admin and day', async () => {
      await move(await members(19));
      expect((await grant(await h.member(30))).ok).toBe(true);
      expect(await grant(await h.member(31))).toMatchObject(
        ok({ moved: 0, request: { number: 7 } }),
      );
      expect(await grant(await h.member(32), {}, h.admin(OTHER_ADMIN))).toMatchObject(
        ok({ moved: 1 }),
      );
      h.clock.advance(Temporal.Duration.from({ hours: 24 }));
      expect(await grant(await h.member(33))).toMatchObject(ok({ moved: 1 }));
    });

    it('files the whole move for a second admin and changes nobody', async () => {
      const { buyers, answer } = await over();
      expect(answer).toMatchObject(ok({ moveId: null, moved: 0, request: { number: 7 } }));
      expect(buyers.map(h.levelOf)).toEqual(['bronze', 'bronze']);
      expect(h.proposed).toMatchObject([
        {
          area: 'money',
          subjectKind: 'memberships.member-move',
          note: REASON,
          risk: 'high',
          after: { action: 'grant', until: UNTIL, members: buyers },
        },
      ]);
    });

    it('refuses it where nobody reviews', async () => {
      h.reviewed = false;
      expect((await over()).answer).toEqual(
        err({ code: 'memberships.grant-limit', limit: 20, used: 19 }),
      );
    });

    it('makes the move on approval, as the approver, and it can be undone', async () => {
      const { buyers } = await over();
      const approver = h.admin(OTHER_ADMIN);
      expect(await applier().check(approver, request())).toBe('ok');
      expect(await applier().apply(approver, request())).toBe('applied');
      expect(buyers.map(h.levelOf)).toEqual(['gold', 'gold']);
      expect(
        await h.moves.usedOn(h.market, OTHER_ADMIN, Temporal.PlainDate.from('2026-12-24')),
      ).toBe(0);
      const found = await h.moves.find(h.market, request().subjectRef as never);
      expect(found).toMatchObject({ movedBy: OTHER_ADMIN, requestId: request().requestId });
      expect(await undo(request().subjectRef)).toEqual(ok({ undone: 2, left: 0 }));
    });

    it('does not make a move that no longer holds, or for who may not', async () => {
      const { buyers } = await over();
      expect(await applier().check(h.admin(OTHER_ADMIN), request())).toBe('ok');
      h.held.clear();
      expect(await applier().check(h.admin(OTHER_ADMIN), request())).toBe('not-permitted');
      expect(
        await applier().apply(h.admin(OTHER_ADMIN), { ...request(), after: { action: 'other' } }),
      ).toBe('gone');
      for (const buyer of buyers) await pause(buyer, true, 'Abuse');
      expect(await applier().apply(h.admin(OTHER_ADMIN), request())).toBe('changed-since');
      for (const buyer of buyers) await pause(buyer, false);
      h.clock.advance(Temporal.Duration.from({ hours: 24 * 100 }));
      expect(await applier().apply(h.admin(OTHER_ADMIN), request())).toBe('changed-since');
      expect(buyers.map(h.levelOf)).toEqual(['bronze', 'bronze']);
    });
  });

  describe('pause and resume', () => {
    it('stops the plan at once without a code, and brings back what is left with one', async () => {
      const buyer = await h.member(1);
      await grant(buyer);
      h.codes.length = 0;
      expect(await pause(buyer, true, 'Abuse')).toEqual(ok({ paused: true }));
      expect(h.levelOf(buyer)).toBeNull();
      expect(h.codes).toEqual([]);
      // An evaluation while paused leaves it so.
      await new EvaluateBuyer(h.gate, h.deps).execute(h.system(), { accountId: buyer });
      expect(h.levelOf(buyer)).toBeNull();
      expect(await grant(buyer)).toMatchObject(err({ fields: [{ code: 'paused' }] }));
      expect(await pause(buyer, false)).toEqual(ok({ paused: false }));
      expect(h.levelOf(buyer)).toBe('gold');
      expect(h.codes).toEqual([GRANT]);
      expect(actions()).toEqual([
        'memberships.member.granted',
        'memberships.member.paused',
        'memberships.member.resumed',
      ]);
    });

    it('refuses a pause without a reason, a reason to resume, and the state it has', async () => {
      const buyer = await h.member(1);
      const field = (path: string, codeOf: string) =>
        err({ code: 'validation.failed', fields: [{ path, code: codeOf }] });
      expect(await pause(buyer, true)).toEqual(field('reason', 'value'));
      expect(await pause(buyer, false, 'Why')).toEqual(field('reason', 'value'));
      expect(await pause(buyer, false)).toEqual(field('paused', 'unchanged'));
      await pause(buyer, true, 'Abuse');
      expect(await pause(buyer, true, 'Again')).toEqual(field('paused', 'unchanged'));
      h.hasCode = false;
      expect(await pause(buyer, false)).toMatchObject(err({ code: 'second-factor.required' }));
    });

    it('pauses no seller', async () => {
      const seller = h.builder.programs.find((p) => p.audience === 'seller')!;
      const answer = await new PauseMember(h.gate, h.deps).execute(h.admin(), {
        memberId: await h.member(1),
        programId: seller.id,
        paused: true,
        reason: 'No',
      });
      expect(answer).toEqual(err({ code: 'memberships.not-found' }));
    });
  });

  describe('one member', () => {
    const view = (memberId: string, audience?: string) =>
      new ViewMember(h.gate, h.deps).execute(h.admin(), { memberId, audience });

    it('answers the plan, what gives it and who changed it', async () => {
      const buyer = await h.member(1, 'Sara M.');
      await grant(buyer);
      expect(await view(buyer)).toMatchObject(
        ok({
          name: 'Sara M.',
          rows: [{ plan: { key: 'gold' }, source: 'admin', actions: ['view', 'grant', 'pause'] }],
          sources: [{ kind: 'admin', plan: { key: 'gold' }, reason: REASON }],
          changes: [
            { from: { key: 'bronze' }, to: { key: 'gold' }, byAdmin: true },
            { from: null, to: { key: 'bronze' }, byAdmin: false },
          ],
          mayGrant: true,
        }),
      );
    });

    it('answers a customer without a plan, and nobody unknown', async () => {
      expect(await view(h.customer(1))).toMatchObject(ok({ rows: [], sources: [], changes: [] }));
      expect(await view(testId(0x999))).toEqual(err({ code: 'memberships.not-found' }));
      expect(await view(testId(1), 'agent')).toMatchObject(err({ code: 'validation.failed' }));
    });
  });
});
