import { Logger } from '@nestjs/common';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { IdentityFacade } from '../../identity';
import type { AdminNames } from '../application/ports/admin-names';

/** The most ids identity names in one call. */
const MAX_IDS = 100;

/** {@link AdminNames} over identity's `changeActors`; a refusal or a fault answers no names. */
export class IdentityAdminNames implements AdminNames {
  readonly #logger = new Logger('CommissionPayoutsAdminNames');

  constructor(private readonly identity: Pick<IdentityFacade, 'changeActors'>) {}

  async namesOf(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<string, string>> {
    const ids = [...new Set(accountIds)];
    const names = new Map<string, string>();
    try {
      for (let at = 0; at < ids.length; at += MAX_IDS) {
        const answer = await this.identity.changeActors(context, ids.slice(at, at + MAX_IDS));
        if (!answer.ok) {
          if (answer.error.code !== 'access.denied') this.#warn(context, answer.error.code);
          return names;
        }
        for (const { accountId, displayName } of answer.value) {
          const name = displayName?.trim();
          if (name) names.set(accountId, name);
        }
      }
    } catch (error) {
      this.#warn(context, error instanceof Error ? error.name : 'unknown');
    }
    return names;
  }

  #warn(context: CallContext, error: string): void {
    this.#logger.warn({
      msg: 'commission-payouts.admin-names-unavailable',
      error,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
