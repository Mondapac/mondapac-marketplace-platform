import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { MemberPeers } from '../application/ports/member-peers';

/**
 * {@link MemberPeers} that answer nothing (fail closed) until `LoyaltyProgramModule` binds identity at
 * start: `LoyaltyModule` is a leaf and cannot import it.
 */
export class LateBoundMemberPeers implements MemberPeers {
  #bound: MemberPeers | null = null;

  bind(peers: MemberPeers): void {
    this.#bound = peers;
  }

  async names(context: CallContext, ids: readonly Id<'Account'>[]) {
    return this.#bound === null ? 'unavailable' : this.#bound.names(context, ids);
  }

  async search(context: CallContext, term: string) {
    return this.#bound === null ? 'unavailable' : this.#bound.search(context, term);
  }

  async standing(context: CallContext, accountId: Id<'Account'>) {
    return this.#bound === null ? 'unavailable' : this.#bound.standing(context, accountId);
  }
}
