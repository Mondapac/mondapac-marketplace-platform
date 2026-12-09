import type { CallContext } from '@mondapac/shared-kernel';
import type { MembershipsFacade } from '../../memberships';
import type {
  SellerAssistantEntitlements,
  SellerAssistantGrant,
} from '../application/ports/seller-assistant';

/**
 * {@link SellerAssistantEntitlements} on the memberships module's single entitlement function
 * (`ownEntitlements`: the calling seller account's own seller, read on each call, fail closed).
 * A throw is read as no entitlement too.
 */
export class MembershipsSellerEntitlements implements SellerAssistantEntitlements {
  constructor(private readonly memberships: MembershipsFacade) {}

  async own(context: CallContext): Promise<SellerAssistantGrant | null> {
    try {
      const answer = await this.memberships.ownEntitlements(context);
      const grant = answer?.assistantSeller ?? null;
      if (grant === null || !grant.value.enabled) return null;
      const { value } = grant;
      return {
        messagesPerMonth: value.messagesPerMonth,
        filesPerMonth: value.filesPerMonth,
        rowsPerFile: value.rowsPerFile,
        features: [...value.features],
        dailySpendCapMicroUsd: value.dailySpendCapMicroUsd,
        source: grant.source.kind,
      };
    } catch {
      return null;
    }
  }
}
