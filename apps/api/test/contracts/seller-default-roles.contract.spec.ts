import { CheckedInRoleSeed } from '../../src/modules/identity/infrastructure/seed/checked-in-role-seed';
import {
  COMMISSION_PAYOUTS_EARNINGS_VIEW,
  COMMISSION_PAYOUTS_OWN_SAVED_FILTER_SHARE,
} from '../../src/modules/commission-payouts/contracts/permissions';
import {
  ORDERING_SELLER_ORDER_CONFIRM_PICKUP,
  ORDERING_SELLER_ORDER_MARK_DELIVERED,
  ORDERING_SELLER_ORDER_MARK_READY,
  ORDERING_SELLER_ORDER_MARK_UNAVAILABLE,
  ORDERING_SELLER_ORDER_NOTE,
  ORDERING_SELLER_ORDER_VIEW,
} from '../../src/modules/ordering/contracts/permissions';
import { realPermissionRegistry } from '../support/permission-registry';

// BUG-026 (ops test S-10): the default seller roles Order Fulfilment and Bookkeeper were seeded
// with no key, so a member invited with either could do nothing. Each default seller role must
// grant what its name says, and no more (least privilege): only unprotected seller keys (5.4 R11),
// and Bookkeeper changes no order, money or team state.

const registry = realPermissionRegistry();
const sellerDefaults = new CheckedInRoleSeed()
  .roles()
  .filter((role) => role.scope === 'seller' && role.kind === 'default');
const keysOf = (seedCode: string): string[] => {
  const role = sellerDefaults.find((r) => r.seedCode === seedCode);
  if (role === undefined) throw new Error(`no default seller role ${seedCode}`);
  return [...role.permissionKeys].sort();
};

describe('the default seller roles grant what their names say (BUG-026)', () => {
  it('gives every default seller role at least one key', () => {
    expect(sellerDefaults.filter((role) => role.permissionKeys.length === 0)).toEqual([]);
  });

  it('lists only known, unprotected seller keys in a default seller role', () => {
    for (const role of sellerDefaults) {
      for (const key of role.permissionKeys) {
        const declaration = registry.get(key);
        expect([role.seedCode, key, declaration?.scope, declaration?.protected]).toEqual([
          role.seedCode,
          key,
          'seller',
          false,
        ]);
      }
    }
  });

  it('Order Fulfilment: sees the orders, marks ready, confirms pickups and deliveries, writes notes', () => {
    expect(keysOf('order-fulfilment')).toEqual(
      [
        ORDERING_SELLER_ORDER_VIEW.key,
        ORDERING_SELLER_ORDER_MARK_READY.key,
        ORDERING_SELLER_ORDER_CONFIRM_PICKUP.key,
        ORDERING_SELLER_ORDER_MARK_DELIVERED.key,
        ORDERING_SELLER_ORDER_NOTE.key,
      ].sort(),
    );
    // Marking units unavailable refunds the customer: protected, the Seller Owner's alone.
    expect(keysOf('order-fulfilment')).not.toContain(ORDERING_SELLER_ORDER_MARK_UNAVAILABLE.key);
  });

  it('Bookkeeper: reads the earnings and the orders, and changes no order, money or team state', () => {
    expect(keysOf('bookkeeper')).toEqual(
      [COMMISSION_PAYOUTS_EARNINGS_VIEW.key, ORDERING_SELLER_ORDER_VIEW.key].sort(),
    );
    // Only view keys. (`ordering.seller-order.view` also lets the member keep personal saved filters
    // of the order list: their own only, since that list refuses a shared filter.)
    expect(keysOf('bookkeeper')).not.toContain(COMMISSION_PAYOUTS_OWN_SAVED_FILTER_SHARE.key);
    expect(keysOf('bookkeeper').every((key) => key.endsWith('.view'))).toBe(true);
  });
});
