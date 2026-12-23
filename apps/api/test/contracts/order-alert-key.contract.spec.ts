import { ORDER_ALERT_KEY } from '../../src/modules/identity/application/use-cases/order-alert-sessions.use-case';
import { ListOwnPushDevices } from '../../src/modules/notifications/application/use-cases/list-own-push-devices.use-case';
import { TurnOnPushDevice } from '../../src/modules/notifications/application/use-cases/turn-on-push-device.use-case';
import { ORDERING_SELLER_ORDER_VIEW } from '../../src/modules/ordering/contracts/permissions';

// identity does not import ordering, so the key a member must hold to be told about orders on a
// phone (Web Push) is written in identity. It must stay the key that shows orders in the panel and
// the one that lets a member turn a phone on: a renamed key would otherwise silence every phone.
describe('the key of the phone notifications (panel sound phase 2)', () => {
  it('is ordering’s seller order view permission, in all three places', () => {
    expect(ORDER_ALERT_KEY).toBe(ORDERING_SELLER_ORDER_VIEW.key);
    expect(ORDERING_SELLER_ORDER_VIEW.scope).toBe('seller');
    for (const type of [TurnOnPushDevice, ListOwnPushDevices]) {
      expect(type.access.rule).toEqual({ kind: 'permissions', allOf: [ORDER_ALERT_KEY] });
    }
  });
});
