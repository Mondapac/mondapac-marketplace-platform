import type { CallContext, Id } from '@mondapac/shared-kernel';

/** Which admins count where one asks for a coupon and another approves it (identity's answer). */
export interface SettledAdmins {
  /** The Platform Administrators who may approve; null when it cannot be read. */
  approvers(context: CallContext): Promise<readonly Id<'Account'>[] | null>;
  /** Whether who asked has been an admin for long enough; null when it cannot be read. */
  isRequesterSettled(context: CallContext, accountId: Id<'Account'>): Promise<boolean | null>;
}

export const SETTLED_ADMINS = Symbol('PROMOTIONS_SETTLED_ADMINS');
