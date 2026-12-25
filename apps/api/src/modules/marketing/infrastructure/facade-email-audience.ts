import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CampaignPushSender } from '../contracts/campaign-push';
import type { CustomerGroupAudienceFacade } from '../../customers';
import type { LegalFacade } from '../../legal';
import type { AudiencePage, EmailAudience } from '../application/ports/email-audience';

/**
 * {@link EmailAudience} on `legal`'s consents of the channel, narrowed by the devices that
 * notifications knows and by a group of `customers`.
 */
export class FacadeEmailAudience implements EmailAudience {
  constructor(
    private readonly legal: LegalFacade,
    private readonly groups: CustomerGroupAudienceFacade,
    private readonly push: Pick<CampaignPushSender, 'reachable'>,
  ) {}

  async page(
    context: CallContext,
    { channel, kind, groupId, after, limit }: Parameters<EmailAudience['page']>[1],
  ): Promise<AudiencePage> {
    const input = { kind, after, limit };
    const agreed =
      channel === 'push'
        ? await this.legal.marketingPushAudience(context, input)
        : await this.legal.marketingEmailAudience(context, input);
    if (!agreed.ok) throw new Error(`the audience could not be read: ${agreed.error.code}`);
    const { nextAfter } = agreed.value;
    const accountIds =
      channel === 'push'
        ? await this.#withDevices(context, agreed.value.accountIds)
        : agreed.value.accountIds;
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

  async #withDevices(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<readonly Id<'Account'>[]> {
    if (accountIds.length === 0) return accountIds;
    const reachable = await this.push.reachable(context, accountIds);
    if (reachable === null) throw new Error('the devices could not be read');
    return accountIds.filter((id) => reachable.has(id));
  }
}
