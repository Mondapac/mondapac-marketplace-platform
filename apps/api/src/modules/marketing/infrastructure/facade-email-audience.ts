import type { CallContext } from '@mondapac/shared-kernel';
import type { CustomerGroupAudienceFacade } from '../../customers';
import type { LegalFacade } from '../../legal';
import type { AudiencePage, EmailAudience } from '../application/ports/email-audience';

/** {@link EmailAudience} on `legal`'s consents, narrowed by a group of `customers`. */
export class FacadeEmailAudience implements EmailAudience {
  constructor(
    private readonly legal: LegalFacade,
    private readonly groups: CustomerGroupAudienceFacade,
  ) {}

  async page(
    context: CallContext,
    { kind, groupId, after, limit }: Parameters<EmailAudience['page']>[1],
  ): Promise<AudiencePage> {
    const agreed = await this.legal.marketingEmailAudience(context, { kind, after, limit });
    if (!agreed.ok) throw new Error(`the audience could not be read: ${agreed.error.code}`);
    const { accountIds, nextAfter } = agreed.value;
    if (groupId === null) return { accountIds, nextAfter, groupVersion: null };
    const members = await this.groups.groupMembersAmong(context, { groupId, accountIds });
    if (members.ok) {
      const { archived, version } = members.value;
      return {
        accountIds: members.value.accountIds,
        nextAfter,
        groupVersion: archived ? null : version,
      };
    }
    // A group that is gone holds nobody; anything else is a failure of the read.
    if (members.error.code !== 'customers.group-not-found') {
      throw new Error(`the group could not be read: ${members.error.code}`);
    }
    return { accountIds: [], nextAfter, groupVersion: null };
  }
}
