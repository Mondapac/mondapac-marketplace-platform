import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/**
 * What a job that sends marketing email asks customers. Which customers of a page are in a group (marketing plan PR 5.3): marketing's campaign email
 * pages the customers who agreed to it and narrows each page by the group, so a group's members
 * are never listed. Rule `system`. Ids only.
 */
export interface CustomerGroupAudienceFacade {
  /**
   * The given customers (at most 500) that are in the group now, a manual one or one with
   * conditions; none while it is archived. `version` rises with every change of the group itself.
   */
  groupMembersAmong(
    context: CallContext,
    input: { readonly groupId: string; readonly accountIds: readonly Id<'Account'>[] },
  ): Promise<
    Result<
      {
        readonly accountIds: readonly Id<'Account'>[];
        readonly archived: boolean;
        readonly version: number;
      },
      | AccessDenied
      | { readonly code: 'validation.failed' }
      | { readonly code: 'customers.group-not-found' }
    >
  >;

  /**
   * A page of the active customers whose last confirmed order was from `from` until before `to`
   * (31 days at most), by account id, at most 500 read (marketing 5.4, the automatic win-back
   * email). A customer who asked for their account to be deleted is left out.
   */
  customersLastOrderedIn(
    context: CallContext,
    input: {
      readonly from: Temporal.Instant;
      readonly to: Temporal.Instant;
      readonly after: Id<'Account'> | null;
      readonly limit: number;
    },
  ): Promise<
    Result<
      {
        readonly customers: readonly {
          readonly accountId: Id<'Account'>;
          readonly lastOrderAt: Temporal.Instant;
        }[];
        readonly nextAfter: Id<'Account'> | null;
      },
      AccessDenied | { readonly code: 'validation.failed' }
    >
  >;
}

export const CUSTOMER_GROUP_AUDIENCE_FACADE = Symbol('CUSTOMER_GROUP_AUDIENCE_FACADE');
