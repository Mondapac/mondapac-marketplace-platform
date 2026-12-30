import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { MemoryPopups } from '../../../../test/support/memory-popup-repository';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { popupRef } from './campaign-display';
import { MemoryCampaignDisplay } from './memory-campaign-display';
import { livePopup } from './live-popup';
import type { PopupRecord } from './ports/popup.repository';

// Which popup version engagement may count (popup upgrade PR 2.1), in both Market fixtures: the
// approved version of a popup inside its window in the caller's Market; a popup that is a draft,
// paused, archived, before or after its window, unknown, of another Market, or named by a malformed
// id answers null, all alike.

const T0 = Temporal.Instant.from('2026-12-23T12:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const POPUP = id<'StorefrontPopup'>(0xd1);
const LIVE = id<'StorefrontPopupVersion'>(0xe2);
const DRAFT = id<'StorefrontPopupVersion'>(0xe3);
const ADMIN = id<'Account'>(0xad);

describe.each(['AU', 'ZZ'] as const)('the popup engagement may count in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  let popups: MemoryPopups;
  let clock: FixedClock;
  let unitOfWork: FakeUnitOfWork;

  const add = async (over: Partial<PopupRecord> = {}, where = market, content: object = {}) => {
    const window = { startsAt: T0.subtract({ hours: 1 }), endsAt: T0.add({ hours: 1 }) };
    await popups.insertPopup(where, {
      id: POPUP,
      format: 'modal',
      internalName: 'Eid specials',
      state: 'approved',
      ...window,
      priority: 50,
      liveVersionId: LIVE,
      draftVersionId: DRAFT,
      submittedVersionId: null,
      submittedBy: null,
      createdAt: T0,
      updatedAt: T0,
      ...over,
    });
    for (const [versionId, versionNo] of [
      [LIVE, 2],
      [DRAFT, 3],
    ] as const) {
      await popups.insertVersion(where, {
        id: versionId,
        popupId: POPUP,
        versionNo,
        format: 'modal',
        internalName: 'Eid specials',
        endsWithOffer: false,
        content,
        targeting: {},
        timing: {},
        priority: 50,
        ...window,
        createdAt: T0,
        createdBy: ADMIN,
      });
    }
  };
  let signUpForms: boolean;
  const read = async (popupId: string = POPUP) => {
    const guestSignUpForms = { openIn: () => Promise.resolve(signUpForms) };
    const result = await livePopup(
      { unitOfWork, popups, clock, guestSignUpForms },
      testCallContext(market, 'anonymous'),
      { id: popupId },
    );
    if (!result.ok) throw new Error('refused');
    return result.value;
  };

  beforeEach(() => {
    signUpForms = true;
    popups = new MemoryPopups();
    clock = new FixedClock(T0);
    unitOfWork = new FakeUnitOfWork();
  });

  it('answers the approved version, not a newer draft, in one read-only unit', async () => {
    await add();
    expect(await read()).toEqual({ id: POPUP, versionNo: 2, signUpForm: false });
    expect(unitOfWork.units).toEqual([{ market: code, options: { readOnly: true } }]);
  });

  it('says when the live version is a sign-up form (guest sign-up PR 1.2)', async () => {
    await add({}, market, { layout: 'sign-up' });
    expect(await read()).toEqual({ id: POPUP, versionNo: 2, signUpForm: true });
  });

  it('answers null for a sign-up form while the Market has them turned off', async () => {
    await add({}, market, { layout: 'sign-up' });
    signUpForms = false;
    expect(await read()).toBeNull();
    // Without the switch at all, too.
    expect(
      await livePopup({ unitOfWork, popups, clock }, testCallContext(market, 'anonymous'), {
        id: POPUP,
      }),
    ).toEqual({ ok: true, value: null });
  });

  it('answers null before and after the window of the popup', async () => {
    await add();
    clock.set(T0.subtract({ hours: 2 }));
    expect(await read()).toBeNull();
    clock.set(T0.add({ hours: 1 }));
    expect(await read()).toBeNull();
  });

  it.each<[string, Partial<PopupRecord>]>([
    ['never approved', { state: 'draft', liveVersionId: null }],
    ['paused', { state: 'paused' }],
    ['archived', { state: 'archived' }],
  ])('answers null for a popup that is %s', async (_name, over) => {
    await add(over);
    expect(await read()).toBeNull();
  });

  it('answers null while the campaigns of the popup do not run, or cannot be read', async () => {
    await add();
    const campaignDisplay = new MemoryCampaignDisplay();
    const answer = () =>
      livePopup(
        { unitOfWork, popups, clock, campaignDisplay },
        testCallContext(market, 'anonymous'),
        { id: POPUP },
      );
    const at = (minutes: number) => T0.add({ minutes });
    campaignDisplay.hold(popupRef(POPUP), { start: at(1), end: at(2) });
    expect(await answer()).toEqual({ ok: true, value: null });
    clock.set(at(1));
    expect(await answer()).toEqual({
      ok: true,
      value: { id: POPUP, versionNo: 2, signUpForm: false },
    });
    campaignDisplay.down = true;
    expect(await answer()).toEqual({ ok: true, value: null });
  });

  it('answers null for an unknown popup and one of another Market', async () => {
    await add({}, other);
    expect(await read()).toBeNull();
    expect(await read(id(0xff))).toBeNull();
  });

  it('reads nothing for a malformed id', async () => {
    expect(await read('not-an-id')).toBeNull();
    expect(await read(42 as unknown as string)).toBeNull();
    expect(unitOfWork.units).toEqual([]);
  });
});
