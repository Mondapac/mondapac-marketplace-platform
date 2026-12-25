import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CampaignEmailChannel, CampaignEmailKind } from '../../domain/campaign-email';

export interface AudiencePage {
  /** The customers of this page the email may go to, by id; may be empty before the end. */
  readonly accountIds: readonly Id<'Account'>[];
  /** Where the next page starts; null at the end. */
  readonly nextAfter: Id<'Account'> | null;
  /** The group's version now; null without a group, or when it is archived or gone. */
  readonly groupVersion: number | null;
}

/**
 * Who may get a campaign email now: the customers who agreed to its kind on its channel (`legal`),
 * for a notification only those with a device turned on (`notifications`), narrowed to the group (`customers`) when it has one. System actor only: an admin never reads an account id.
 */
export interface EmailAudience {
  /** Throws when it cannot be read, so the run ends and nobody is skipped. */
  page(
    context: CallContext,
    input: {
      readonly channel: CampaignEmailChannel;
      readonly kind: CampaignEmailKind;
      readonly groupId: Id<'CustomerGroup'> | null;
      readonly after: Id<'Account'> | null;
      readonly limit: number;
    },
  ): Promise<AudiencePage>;
}

export const EMAIL_AUDIENCE = Symbol('EMAIL_AUDIENCE');
