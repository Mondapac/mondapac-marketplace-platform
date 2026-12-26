import { LISTS_AUDIT_LIST_KEYS } from '../../../lists/domain/audit';
import {
  PROMOTIONS_OWN_PROMOTION_MANAGE,
  PROMOTIONS_PROMOTION_MANAGE,
  PROMOTIONS_PROMOTION_VIEW,
  PROMOTIONS_REFERRAL_DECIDE,
  PROMOTIONS_REFERRAL_VIEW,
} from '../../contracts/permissions';
import { ListAdminPromotions } from '../use-cases/list-admin-promotions.use-case';
import { ListAdminCoupons } from '../use-cases/list-admin-coupons.use-case';
import { ListOwnAmounts } from '../use-cases/list-own-amounts.use-case';
import { ListReferrals } from '../use-cases/list-referrals.use-case';
import { ListReviewQueue } from '../use-cases/list-review-queue.use-case';
import { ListOwnPromotionPage } from '../use-cases/list-own-promotion-page.use-case';
import { PROMOTIONS_LISTS } from './list-definitions';

// The saved-filter document of the admin Promotions list: closed, versioned, read by the list's own
// reader and guarded by the key of the list.

const LIST = PROMOTIONS_LISTS[0]!;
const OWN = PROMOTIONS_LISTS[4]!;
const SAVED = { v: 1, view: 'all', sort: 'created', direction: 'desc' };

describe('the saved filters of the Promotions list', () => {
  it('are guarded by the key the list checks, shared with the manage key, and in the audit words', () => {
    expect(LIST).toMatchObject({
      listKey: 'admin.promotions.promotions',
      population: 'admin',
      viewKey: PROMOTIONS_PROMOTION_VIEW.key,
      shareKey: PROMOTIONS_PROMOTION_MANAGE.key,
    });
    expect(ListAdminPromotions.access.rule).toEqual({
      kind: 'permissions',
      allOf: [LIST.viewKey],
    });
    expect(LISTS_AUDIT_LIST_KEYS as readonly string[]).toContain(LIST.listKey);
  });

  it('keep a document the list accepts', () => {
    const saved = {
      ...SAVED,
      view: 'active',
      q: 'cart',
      filters: {
        type: 'CART_CODE',
        owner: 'PLATFORM',
        funding: 'PLATFORM',
        status: 'ACTIVE',
        budget: 'warning',
      },
      sort: 'ends',
      direction: 'asc',
    };
    expect(LIST.parsePayload(saved)).toEqual({ ok: true, value: saved });
  });

  it.each([
    [{ ...SAVED, view: 'soon' }, 'payload.view'],
    [{ ...SAVED, sort: 'money' }, 'payload.sort'],
    [{ ...SAVED, filters: { type: 'X' } }, 'payload.filters.type'],
    [{ ...SAVED, filters: { budget: 'low' } }, 'payload.filters.budget'],
    [{ ...SAVED, filters: { page: '2' } }, 'payload.filters.page'],
  ])('refuse %j', (payload, path) => {
    expect(LIST.parsePayload(payload)).toMatchObject({ ok: false, error: { fields: [{ path }] } });
  });
});

describe('the saved filters of the review queue', () => {
  const QUEUE = PROMOTIONS_LISTS[1]!;
  const saved = { v: 1, view: 'open', sort: 'opened', direction: 'asc' };

  it('are guarded and shared by the key of the queue, and in the audit words', () => {
    expect(QUEUE).toMatchObject({
      listKey: 'admin.promotions.reviews',
      population: 'admin',
      viewKey: PROMOTIONS_PROMOTION_MANAGE.key,
      shareKey: PROMOTIONS_PROMOTION_MANAGE.key,
    });
    expect(ListReviewQueue.access.rule).toEqual({ kind: 'permissions', allOf: [QUEUE.viewKey] });
    expect(LISTS_AUDIT_LIST_KEYS as readonly string[]).toContain(QUEUE.listKey);
  });

  it('keep a document the queue accepts and refuse any other', () => {
    const filled = {
      ...saved,
      q: 'sale',
      filters: {
        reason: 'NEW_SELLER,HIGH_DISCOUNT',
        type: 'SELLER_SALE',
        seller: '01990000-0000-7000-8000-000000000001',
      },
    };
    expect(QUEUE.parsePayload(filled)).toEqual({ ok: true, value: filled });
    for (const [payload, path] of [
      [{ ...saved, view: 'soon' }, 'payload.view'],
      [{ ...saved, sort: 'name' }, 'payload.sort'],
      [{ ...saved, filters: { reason: 'X' } }, 'payload.filters.reason'],
      [{ ...saved, filters: { seller: 'x' } }, 'payload.filters.seller'],
    ] as const) {
      expect(QUEUE.parsePayload(payload)).toMatchObject({
        ok: false,
        error: { fields: [{ path }] },
      });
    }
  });
});

describe('the saved filters of the coupons', () => {
  const COUPONS = PROMOTIONS_LISTS[2]!;

  it('are guarded by the key the list checks, shared with the manage key, and in the audit words', () => {
    expect(COUPONS).toMatchObject({
      listKey: 'admin.promotions.coupons',
      population: 'admin',
      viewKey: PROMOTIONS_PROMOTION_VIEW.key,
      shareKey: PROMOTIONS_PROMOTION_MANAGE.key,
    });
    expect(ListAdminCoupons.access.rule).toEqual({ kind: 'permissions', allOf: [COUPONS.viewKey] });
    expect(LISTS_AUDIT_LIST_KEYS as readonly string[]).toContain(COUPONS.listKey);
  });

  it('keep a document the list accepts and refuse any other', () => {
    const filled = {
      ...SAVED,
      view: 'used-up',
      q: 'gift',
      filters: {
        kind: 'GROUP,PERSONAL',
        source: 'GIFT,APOLOGY',
        status: 'USED_UP',
        mode: 'test',
        customer: '01990000-0000-7000-8000-000000000001',
      },
      sort: 'uses',
    };
    expect(COUPONS.parsePayload(filled)).toEqual({ ok: true, value: filled });
    for (const [payload, path] of [
      [{ ...SAVED, view: 'soon' }, 'payload.view'],
      [{ ...SAVED, sort: 'ends' }, 'payload.sort'],
      [{ ...SAVED, filters: { kind: 'X' } }, 'payload.filters.kind'],
      [{ ...SAVED, filters: { customer: 'x' } }, 'payload.filters.customer'],
    ] as const) {
      expect(COUPONS.parsePayload(payload)).toMatchObject({
        ok: false,
        error: { fields: [{ path }] },
      });
    }
  });
});

describe('the saved filters of the referrals', () => {
  const REFERRALS = PROMOTIONS_LISTS[3]!;

  it('are guarded by the key the list checks, shared with the decide key, and in the audit words', () => {
    expect(REFERRALS).toMatchObject({
      listKey: 'admin.promotions.referrals',
      population: 'admin',
      viewKey: PROMOTIONS_REFERRAL_VIEW.key,
      shareKey: PROMOTIONS_REFERRAL_DECIDE.key,
    });
    expect(ListReferrals.access.rule).toEqual({ kind: 'permissions', allOf: [REFERRALS.viewKey] });
    expect(LISTS_AUDIT_LIST_KEYS as readonly string[]).toContain(REFERRALS.listKey);
  });

  it('keep a document the list accepts and refuse any other', () => {
    const filled = {
      ...SAVED,
      view: 'refused',
      filters: {
        reason: 'SAME_ADDRESS,BUDGET_USED',
        refusal: 'NOT_GENUINE',
        customer: '01990000-0000-7000-8000-000000000001',
      },
      sort: 'held',
    };
    expect(REFERRALS.parsePayload(filled)).toEqual({ ok: true, value: filled });
    for (const [payload, path] of [
      [{ ...SAVED, view: 'soon' }, 'payload.view'],
      [{ ...SAVED, sort: 'cost' }, 'payload.sort'],
      [{ ...SAVED, filters: { reason: 'X' } }, 'payload.filters.reason'],
      [{ ...SAVED, filters: { customer: 'x' } }, 'payload.filters.customer'],
    ] as const) {
      expect(REFERRALS.parsePayload(payload)).toMatchObject({
        ok: false,
        error: { fields: [{ path }] },
      });
    }
  });
});

describe("the saved filters of a seller's own promotions", () => {
  it('are guarded by the key the list checks, and in the audit words', () => {
    expect(OWN).toMatchObject({
      listKey: 'seller.promotions.promotions',
      population: 'seller',
      viewKey: PROMOTIONS_OWN_PROMOTION_MANAGE.key,
      shareKey: PROMOTIONS_OWN_PROMOTION_MANAGE.key,
    });
    expect(ListOwnPromotionPage.access.rule).toEqual({ kind: 'permissions', allOf: [OWN.viewKey] });
    expect(LISTS_AUDIT_LIST_KEYS as readonly string[]).toContain(OWN.listKey);
  });

  it('keep a document the list accepts and refuse what only the admin list has', () => {
    const saved = {
      ...SAVED,
      view: 'waiting',
      filters: { type: 'CART_CODE', status: 'PENDING_APPROVAL', budget: 'warning' },
    };
    expect(OWN.parsePayload(saved)).toEqual({ ok: true, value: saved });
    for (const [payload, path] of [
      [{ ...SAVED, view: 'needs-review' }, 'payload.view'],
      [{ ...SAVED, filters: { owner: 'SELLER' } }, 'payload.filters.owner'],
      [{ ...SAVED, filters: { type: 'FREE_SHIPPING' } }, 'payload.filters.type'],
    ] as const) {
      expect(OWN.parsePayload(payload)).toMatchObject({ ok: false, error: { fields: [{ path }] } });
    }
  });
});

describe.each([
  ['areas', 5],
  ['sellers', 6],
] as const)('the saved filters of the free delivery amounts by %s', (kind, index) => {
  const AMOUNTS = PROMOTIONS_LISTS[index]!;
  const saved = { v: 1, view: 'own', sort: 'amount', direction: 'desc' };

  it('are guarded and shared by the key the list checks, and in the audit words', () => {
    expect(AMOUNTS).toMatchObject({
      listKey: `admin.promotions.free-delivery-${kind}`,
      population: 'admin',
      viewKey: PROMOTIONS_PROMOTION_MANAGE.key,
      shareKey: PROMOTIONS_PROMOTION_MANAGE.key,
    });
    expect(ListOwnAmounts.access.rule).toEqual({ kind: 'permissions', allOf: [AMOUNTS.viewKey] });
    expect(LISTS_AUDIT_LIST_KEYS as readonly string[]).toContain(AMOUNTS.listKey);
  });

  it('keep what the list accepts; the area words are for the areas only', () => {
    const amounts = { ...saved, filters: { amountFrom: '100', amountTo: '9900' } };
    expect(AMOUNTS.parsePayload(amounts)).toEqual({ ok: true, value: amounts });
    const places = { ...saved, filters: { region: 'QLD,NSW', delivers: 'yes' } };
    expect(AMOUNTS.parsePayload(places).ok).toBe(kind === 'areas');
    expect(AMOUNTS.parsePayload({ ...saved, view: 'unknown' }).ok).toBe(kind === 'areas');
    expect(AMOUNTS.parsePayload({ ...saved, filters: { amountFrom: '-1' } }).ok).toBe(false);
  });
});
