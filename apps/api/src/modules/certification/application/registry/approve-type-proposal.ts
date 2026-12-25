import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { StepUpRefusal } from '../../../../platform/authz';
import { CERTIFICATION_TYPE_SELF_APPROVE_STEP_UP } from '../../contracts/step-up';
import { selfApprovalSubject, type DecisionMode } from '../../domain/registry';
import type { StoredProposal } from '../ports/registry.repository';
import { invalid, type RegistryDependencies, type ValidationFailure } from './registry.shared';

/** What the audit row of an approved type proposal says about the decision. */
export interface TypeDecisionRecord {
  readonly proposalId: Id<'RelaxationProposal'>;
  readonly proposalVersion: number;
  readonly decisionMode: DecisionMode;
  readonly reasonGiven: boolean;
  readonly stepUpSessionId: Id<'Session'> | null;
  readonly stepUpVerifiedAt: Temporal.Instant | null;
}

/**
 * Makes the type of an approvable proposal active and closes the proposal, inside the approval's
 * open unit; the caller has checked the rule (`mode`) and that nothing the admin read has moved.
 * Lock order: the type row, then its proposal; both writes are under the version that was read.
 *
 * A `single-admin` decision needs a reason, and spends a two-step code given for exactly this
 * proposal. The code goes last, after both rows are locked at the version read: its subject comes
 * from the stored proposal, never from the request, and a stale version or a missing code rolls
 * the whole unit back. A second admin's approval takes no reason: refusing one keeps a client from
 * believing it was stored.
 */
export async function approveTypeProposal(
  deps: RegistryDependencies,
  context: CallContext,
  approval: {
    readonly proposal: StoredProposal;
    readonly type: { readonly id: Id<'CertificationType'>; readonly version: number };
    readonly mode: DecisionMode;
    readonly reason: string | null;
    readonly accountId: Id<'Account'>;
    readonly now: Temporal.Instant;
  },
): Promise<Result<TypeDecisionRecord, ValidationFailure | StepUpRefusal>> {
  const { proposal, type, mode, reason } = approval;
  const { market } = context;
  const single = mode === 'single-admin';
  if (single && reason === null) return invalid('reason', 'required');
  if (!single && reason !== null) return invalid('reason', 'not-expected');
  await deps.registry.setTypeStatus(market, type.id, 'active', type.version);
  const singleAdmin =
    single && reason !== null
      ? { reasonCiphertext: await deps.cipher.sealDecisionReason(market, proposal.id, reason) }
      : undefined;
  await deps.registry.closeProposal(market, {
    id: proposal.id,
    expectedVersion: proposal.version,
    state: 'approved',
    decidedByAccountId: approval.accountId,
    decidedAt: approval.now,
    ...(singleAdmin === undefined ? {} : { singleAdmin }),
  });
  const decision = {
    proposalId: proposal.id,
    proposalVersion: proposal.version,
    decisionMode: mode,
    reasonGiven: singleAdmin !== undefined,
  };
  if (!single) return ok({ ...decision, stepUpSessionId: null, stepUpVerifiedAt: null });
  const spent = await deps.stepUp.consume(
    context,
    CERTIFICATION_TYPE_SELF_APPROVE_STEP_UP,
    selfApprovalSubject(proposal),
  );
  if (!spent.ok) return err(spent.error);
  return ok({
    ...decision,
    stepUpSessionId: spent.value.sessionId,
    stepUpVerifiedAt: spent.value.verifiedAt,
  });
}
