import { Logger } from '@nestjs/common';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { IdentityFacade } from '../../identity';
import type { WalletAdmins } from '../application/ports/wallet-admins';

/** The most ids identity names in one call. */
const MAX_IDS = 100;

/** {@link WalletAdmins} over identity's facade. */
export class IdentityWalletAdmins implements WalletAdmins {
  readonly #logger = new Logger('WalletAdmins');

  constructor(
    private readonly identity: Pick<IdentityFacade, 'changeActors' | 'settledPlatformAdmins'>,
  ) {}

  async namesOf(
    context: CallContext,
    ids: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<string, string>> {
    const asked = [...new Set(ids)];
    const names = new Map<string, string>();
    try {
      for (let from = 0; from < asked.length; from += MAX_IDS) {
        const answer = await this.identity.changeActors(context, asked.slice(from, from + MAX_IDS));
        if (!answer.ok) continue;
        for (const { accountId, displayName } of answer.value) {
          if (displayName) names.set(accountId, displayName);
        }
      }
    } catch (error) {
      this.#logger.warn({
        msg: 'wallet.admin-names-unavailable',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
    }
    return names;
  }

  /** identity logs a read that failed. */
  async settled(context: CallContext): Promise<readonly Id<'Account'>[] | null> {
    try {
      const answer = await this.identity.settledPlatformAdmins(context);
      return answer.ok ? answer.value : null;
    } catch {
      return null;
    }
  }
}
