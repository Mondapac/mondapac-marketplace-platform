import { Logger } from '@nestjs/common';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { IdentityFacade } from '../../identity';
import type { AdminNames } from '../application/ports/admin-names';

/** The most ids identity names in one call. */
const MAX_IDS = 100;

/** {@link AdminNames} over identity's `changeActors`; a refusal or a fault answers no names. */
export class IdentityAdminNames implements AdminNames {
  readonly #logger = new Logger('TaxAdminNames');

  constructor(private readonly identity: Pick<IdentityFacade, 'changeActors'>) {}

  async namesOf(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<string, string>> {
    const ids = [...new Set(accountIds)].slice(0, MAX_IDS);
    if (ids.length === 0) return new Map();
    try {
      const answer = await this.identity.changeActors(context, ids);
      if (!answer.ok) return new Map();
      return new Map(
        answer.value.flatMap(({ accountId, displayName }): [string, string][] =>
          displayName ? [[accountId, displayName]] : [],
        ),
      );
    } catch (error) {
      this.#logger.warn({
        msg: 'tax.admin-names-unavailable',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return new Map();
    }
  }
}
