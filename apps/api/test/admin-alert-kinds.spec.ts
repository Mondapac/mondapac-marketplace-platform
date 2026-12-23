import {
  ADMIN_NOTICE_KINDS,
  ADMIN_SELLER_REINSTATED_HOLD_REMAINS,
} from '../src/modules/notifications/domain/in-app-notice';
import { ADMIN_ALERT_KINDS } from '../src/modules/settings/domain/definitions';

// The Admin alerts setting names the notice kinds of `notifications` without importing them: a new
// admin notice must be offered there too, or nobody could make it ring.

const OVERDUE = 'system-request-overdue';

it('offers every admin notice kind as an alert that can be urgent', () => {
  const kinds = new Set(
    ADMIN_NOTICE_KINDS
      // The admin panel has no text for this one yet, so it cannot be offered.
      .filter((kind) => kind !== ADMIN_SELLER_REINSTATED_HOLD_REMAINS)
      .map((kind) => kind.replace(/^admin\./, ''))
      .map((kind) => (kind.startsWith(`${OVERDUE}-`) ? OVERDUE : kind)),
  );
  expect([...ADMIN_ALERT_KINDS].sort()).toEqual([...kinds].sort());
});
