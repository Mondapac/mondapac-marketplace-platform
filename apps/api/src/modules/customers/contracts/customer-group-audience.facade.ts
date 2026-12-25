import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/**
 * Which customers of a page are in a group (marketing plan PR 5.3): marketing's campaign email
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
}

export const CUSTOMER_GROUP_AUDIENCE_FACADE = Symbol('CUSTOMER_GROUP_AUDIENCE_FACADE');
