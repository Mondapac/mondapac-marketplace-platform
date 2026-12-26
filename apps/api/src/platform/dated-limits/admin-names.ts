import { Logger } from '@nestjs/common';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { LimitDependencies } from './ports';

/** The most ids identity names in one call. */
const MAX_IDS = 100;
const logger = new Logger('LimitAdminNames');

/** The part of identity's facade that names admins. */
export interface ChangeActorNames {
  changeActors(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<
    Result<readonly { readonly accountId: string; readonly displayName?: string | null }[], unknown>
  >;
}

/** `namesOf` over identity's `changeActors`; a refusal or a fault answers no names. */
export const limitAdminNames =
  (identity: ChangeActorNames): LimitDependencies<string>['namesOf'] =>
  async (context, accountIds) => {
    const ids = [...new Set(accountIds)];
    const names = new Map<string, string>();
    try {
      for (let at = 0; at < ids.length; at += MAX_IDS) {
        const answer = await identity.changeActors(context, ids.slice(at, at + MAX_IDS));
        if (!answer.ok) return new Map();
        for (const { accountId, displayName } of answer.value) {
          if (displayName) names.set(accountId, displayName);
        }
      }
      return names;
    } catch (error) {
      logger.warn({
        msg: 'limits.admin-names-unavailable',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return new Map();
    }
  };
