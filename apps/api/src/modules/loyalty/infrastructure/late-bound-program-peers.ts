import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { ProgramPeers } from '../application/ports/program-peers';

/**
 * {@link ProgramPeers} that know nothing (fail closed) until `LoyaltyProgramModule` binds the real
 * facades at start: `LoyaltyModule` is a leaf and cannot import their modules.
 */
export class LateBoundProgramPeers implements ProgramPeers {
  #bound: ProgramPeers | null = null;

  bind(peers: ProgramPeers): void {
    this.#bound = peers;
  }

  plans(context: CallContext) {
    return this.#bound === null ? Promise.resolve(null) : this.#bound.plans(context);
  }

  salesOfLastMonth(context: CallContext) {
    return this.#bound === null ? Promise.resolve(null) : this.#bound.salesOfLastMonth(context);
  }

  planNames(context: CallContext) {
    return this.#bound === null ? Promise.resolve(null) : this.#bound.planNames(context);
  }

  memberLevels(context: CallContext, accountIds: readonly Id<'Account'>[]) {
    return this.#bound === null
      ? Promise.resolve(null)
      : this.#bound.memberLevels(context, accountIds);
  }

  adminNames(context: CallContext, accountIds: readonly Id<'Account'>[]) {
    return this.#bound === null
      ? Promise.resolve(new Map<string, string>())
      : this.#bound.adminNames(context, accountIds);
  }

  settledAdmins(context: CallContext) {
    return this.#bound === null ? Promise.resolve(null) : this.#bound.settledAdmins(context);
  }
}
