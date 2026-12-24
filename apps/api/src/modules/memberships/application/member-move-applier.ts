import type { CallContext } from '@mondapac/shared-kernel';
import type {
  ApplyOutcome,
  RevertRequest,
  SystemChangeApplier,
} from '../../../platform/change-review/change-review';
import { applyPlannedMove, checkPlannedMove } from './member-grants-flow';
import type { MembersDependencies } from './members-dependencies';
import { adminAccountId } from './memberships-flow';
import { MEMBERSHIPS_MEMBER_GRANT } from '../contracts/permissions';

/**
 * `memberships.member-move` (System requests): plans for more buyers than one admin may give in a
 * day. The approval checks what the route checks, works the move out again and makes it as the
 * approving admin; it can then be undone like any other move.
 */
export class MemberMoveApplier implements SystemChangeApplier {
  constructor(private readonly deps: MembersDependencies) {}

  async check(context: CallContext, request: RevertRequest): Promise<'ok' | 'not-permitted'> {
    try {
      if (adminAccountId(context) === null) return 'not-permitted';
      const mayMove = await this.deps.probes[MEMBERSHIPS_MEMBER_GRANT.key]?.execute(context, {});
      if (mayMove?.ok !== true) return 'not-permitted';
      return (await checkPlannedMove(this.deps, context, request)) ? 'ok' : 'not-permitted';
    } catch {
      return 'not-permitted';
    }
  }

  apply(context: CallContext, request: RevertRequest): Promise<ApplyOutcome> {
    return applyPlannedMove(this.deps, context, request);
  }
}
