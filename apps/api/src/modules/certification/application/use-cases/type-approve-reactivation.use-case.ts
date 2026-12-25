import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type StepUpRefusal,
  type UseCaseGate,
} from '../../../../platform/authz';
import { CERTIFICATION_TYPE_EDIT } from '../../contracts/permissions';
import { TypeReactivationApprovedAudit } from '../../domain/audit';
import { CertificationTypeActivated } from '../../domain/events';
import {
  reactivateType,
  changeReasonIn,
  DEFAULT_TYPE_APPROVAL_RULE,
  type ProposalProblem,
  type TypeStatusProblem,
} from '../../domain/registry';
import { approveTypeProposal } from '../registry/approve-type-proposal';
import {
  adminOf,
  invalid,
  parseProposalId,
  parseTypeId,
  registryFailure,
  versionIn,
  type RegistryDependencies,
  type ValidationFailure,
} from '../registry/registry.shared';

export interface TypeApproveReactivationInput {
  readonly typeId: unknown;
  readonly proposalId: unknown;
  /** The proposal's version the approving admin read. */
  readonly version: unknown;
  /** Required when the proposer approves alone, refused otherwise; at most 500 characters. */
  readonly reason?: unknown;
}

export interface TypeApproveReactivationOutput {
  readonly typeId: string;
  readonly proposalId: string;
  readonly status: 'active';
  readonly typeVersion: number;
}

export type TypeApproveReactivationFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'proposal.not-found' }
  | { readonly code: 'conflict.stale' }
  | StepUpRefusal
  | ProposalProblem
  | TypeStatusProblem
  | ValidationFailure;

/**
 * `type.approve-reactivation` (certification design 3.6, 7.2; H1): a second admin with
 * `certification.type.edit`, not the proposer (`review.second-admin-required`), makes an inactive
 * type active again. One unit: the proposal `approved` under its version, the status under the
 * type's version, `certification.type.reactivation-approved`, `certification-type-activated.v1`.
 * While the Market's rule "New certificate types need a second admin" is off, the proposer may
 * approve it alone with a reason and a two-step code (`approveTypeProposal`).
 * A type whose published revision moved since the proposal refuses with `conflict.stale`, so the
 * second admin never activates content they did not see.
 * Activation of a type for sellers (Kosher, Vegan; Q1) is this transition. Rule: key
 * `certification.type.edit` (protected), not acting-as.
 */
export class TypeApproveReactivation extends UseCase<
  TypeApproveReactivationInput,
  TypeApproveReactivationOutput,
  TypeApproveReactivationFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'certification.type-approve-reactivation',
    rule: { kind: 'permissions', allOf: [CERTIFICATION_TYPE_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RegistryDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: TypeApproveReactivationInput,
  ): Promise<Result<TypeApproveReactivationOutput, TypeApproveReactivationFailure>> {
    const admin = adminOf(context, { write: true });
    if (admin === null) return err({ code: 'access.denied' });
    if (typeof input !== 'object' || input === null) return invalid('body', 'type');
    const typeId = parseTypeId(input.typeId);
    if (typeId === null) return invalid('typeId', 'format');
    const proposalId = parseProposalId(input.proposalId);
    if (proposalId === null) return invalid('proposalId', 'format');
    const version = versionIn(input.version);
    if (!version.ok) return err(version.error);
    const reason = changeReasonIn(input.reason);
    if (!reason.ok) return invalid('reason', reason.code);
    const { deps } = this;
    const { market } = context;
    const now = deps.clock.now();
    return deps.unitOfWork
      .run<TypeApproveReactivationOutput, TypeApproveReactivationFailure>(market, async () => {
        const proposal = await deps.registry.proposal(market, proposalId);
        if (
          proposal === null ||
          proposal.subject !== 'type-reactivation' ||
          proposal.subjectId !== typeId
        ) {
          return err({ code: 'proposal.not-found' } as const);
        }
        const type = await deps.registry.type(market, typeId);
        if (type === null) return err({ code: 'proposal.not-found' } as const);
        const rule = (await deps.registry.typeApprovalRule(market)) ?? DEFAULT_TYPE_APPROVAL_RULE;
        const mode = reactivateType(type.status, proposal, admin.accountId, rule);
        if (!mode.ok) return err(mode.error);
        if (proposal.version !== version.value) return err({ code: 'conflict.stale' } as const);
        // The second admin approves the type as it was proposed: a revision published since the
        // proposal (design 5, as for type-approve-relaxation) makes the approval stale.
        if (type.publishedRevisionId !== proposal.basedOnRevisionId) {
          return err({ code: 'conflict.stale' } as const);
        }
        const decided = await approveTypeProposal(deps, context, {
          proposal,
          type,
          mode: mode.value,
          reason: reason.value,
          accountId: admin.accountId,
          now,
        });
        if (!decided.ok) return err(decided.error);
        await deps.audit.record(
          context,
          TypeReactivationApprovedAudit.entry(typeId, { after: decided.value }),
        );
        await deps.outbox.append(context, [
          CertificationTypeActivated.record({
            aggregateId: typeId,
            aggregateVersion: type.version + 1,
            occurredAt: now,
            payload: { typeId },
          }),
        ]);
        return ok({
          typeId,
          proposalId,
          status: 'active' as const,
          typeVersion: type.version + 1,
        });
      })
      .catch((error: unknown) =>
        registryFailure(context, 'certification.type-approve-reactivation', error),
      );
  }
}
