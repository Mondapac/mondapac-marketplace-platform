import { Temporal } from '@mondapac/shared-kernel';
import {
  filledIn,
  SELLER_SIGN_UP_STAGES,
  sellerSignUpFunnelOf,
  type SellerProgressTimes,
  type SellerSignUpTimes,
} from './seller-sign-ups';

const START = Temporal.Instant.from('2026-12-01T00:00:00Z');
const at = (minutes: number) => START.add({ minutes });
const NONE: SellerProgressTimes = {
  business: null,
  store: null,
  address: null,
  submitted: null,
  approved: null,
  firstProduct: null,
  firstSale: null,
};
const signUp = (times: Partial<SellerSignUpTimes>): SellerSignUpTimes => ({
  started: START,
  emailProven: at(1),
  ...NONE,
  ...times,
});
const countsOf = (funnel: ReturnType<typeof sellerSignUpFunnelOf>) =>
  Object.fromEntries(funnel.stages.map(({ stage, count }) => [stage, count]));

describe('the seller sign-up funnel', () => {
  it('counts a stage only with every stage before it, whatever order they ended in', () => {
    const funnel = sellerSignUpFunnelOf(10, [
      signUp({}),
      // The address without the store: only the business step counts.
      signUp({ business: at(5), address: at(6) }),
      signUp({ business: at(9), store: at(4), address: at(5), submitted: at(20) }),
    ]);
    expect(countsOf(funnel)).toEqual({
      started: 10,
      emailProven: 3,
      business: 2,
      store: 1,
      address: 1,
      submitted: 1,
      approved: 0,
      firstProduct: 0,
      firstSale: 0,
    });
    expect(funnel.stages.map(({ stage }) => stage)).toEqual(SELLER_SIGN_UP_STAGES);
  });

  it('gives shares and medians, never a negative time', () => {
    const funnel = sellerSignUpFunnelOf(8, [
      // Email after 1, 2, 3, 4, 5 and 60 minutes; the store done before the business.
      ...[1, 2, 3, 4, 5, 60].map((minutes) =>
        signUp({
          emailProven: at(minutes),
          business: at(100),
          store: at(80),
          address: at(100 + minutes),
          submitted: at(200),
        }),
      ),
    ]);
    const stage = Object.fromEntries(funnel.stages.map((figures) => [figures.stage, figures]));
    expect(stage.started).toEqual({
      stage: 'started',
      count: 8,
      ofStartedBp: 10_000,
      ofPreviousBp: null,
      medianSeconds: null,
    });
    expect(stage.emailProven).toEqual({
      stage: 'emailProven',
      count: 6,
      ofStartedBp: 7500,
      ofPreviousBp: 7500,
      medianSeconds: 210,
    });
    expect(stage.store).toMatchObject({ count: 6, ofPreviousBp: 10_000, medianSeconds: 0 });
    expect(stage.approved).toMatchObject({ count: 0, ofPreviousBp: 0, medianSeconds: null });
    // Nobody to divide by: no share, never 0 %.
    expect(stage.firstProduct).toMatchObject({ count: 0, ofStartedBp: 0, ofPreviousBp: null });
    expect(funnel.startToSubmittedSeconds).toBe(200 * 60);
  });

  it('holds shares and medians back below five', () => {
    const funnel = sellerSignUpFunnelOf(
      4,
      [1, 2, 3, 4].map((minutes) => signUp({ emailProven: at(minutes) })),
    );
    for (const figures of funnel.stages) {
      expect(figures).toMatchObject({ ofStartedBp: null, ofPreviousBp: null, medianSeconds: null });
    }
    expect(funnel.startToSubmittedSeconds).toBeNull();
  });

  it('fills in only what is new and never moves a time', () => {
    const kept = { ...NONE, business: at(5) };
    expect(filledIn(kept, { business: at(3), store: null })).toBeNull();
    expect(filledIn(kept, {})).toBeNull();
    expect(filledIn(kept, { business: null, store: at(7) })).toEqual({ ...kept, store: at(7) });
  });
});
