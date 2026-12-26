import { Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import type { LoyaltyInvitesFacade } from '../../loyalty';
import type { InvitePoints, InvitePointsNow } from '../application/ports/invite-points';

const logger = new Logger('InvitePoints');

/** {@link InvitePoints} from loyalty. A failure is told as not known and never thrown. */
export class FacadeInvitePoints implements InvitePoints {
  constructor(private readonly loyalty: LoyaltyInvitesFacade) {}

  async now(context: CallContext): Promise<InvitePointsNow> {
    const answer = await this.loyalty.pointsNow(context).catch(() => null);
    if (answer?.ok) return { known: true, ...answer.value };
    logger.warn({
      msg: 'promotions.invite-points-unread',
      code: answer === null ? 'threw' : answer.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return { known: false };
  }
}
