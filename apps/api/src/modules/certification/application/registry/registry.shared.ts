import { err, parseId } from '@mondapac/shared-kernel';
import type { Clock, Id, IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { SystemRequestRecorder } from '../../../system-requests';
import type { StepUpProofConsumer } from '../../../../platform/authz';
import { CERTIFICATION_TYPE_SELF_APPROVE_STEP_UP } from '../../contracts/step-up';
import {
  approvalMode,
  closeProposal,
  DEFAULT_TYPE_APPROVAL_RULE,
  selfApprovalSubject,
  type ProposalAction,
  type TypeApprovalRule,
} from '../../domain/registry';
import { typeRevisionDiff, type TypeRevisionDiffEntry } from '../../domain/type-revision';
import type { CatalogReferences } from '../ports/catalog-references';
import type { ChangeReasonRead, RegistryCipher } from '../ports/registry-cipher';
import type {
  CertificationRegistryRepository,
  StoredProposal,
  StoredTypeRevision,
} from '../ports/registry.repository';
import { invalid, type ValidationFailure } from '../review/review.shared';

/** The ports the registry use cases share (certification slice 12); each uses its part. */
export interface RegistryDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly registry: CertificationRegistryRepository;
  readonly cipher: RegistryCipher;
  /** Spends an admin's two-step code: a self-approval, and a change of the approval rule. */
  readonly stepUp: StepUpProofConsumer;
  readonly audit: AuditWriter;
  readonly outbox: OutboxWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /**
   * Admin Inbox › System requests (area certification): a published revision of a type or of a
   * claim policy opens its review in the unit of the save (certification-review.ts).
   */
  readonly review: SystemRequestRecorder;
  /** The Market's Published languages, default first (a type revision names every one). */
  readonly supportedLocales: (market: MarketContext) => readonly string[];
  /** The languages a revision may also carry: Draft and Published (default `supportedLocales`). */
  readonly writableLocales?: (market: MarketContext) => readonly string[];
  /** The badge artwork keys a revision may name (configuration, FE-091). */
  readonly badgeArtworkKeys: readonly string[];
  /** Which business activities a type may newly be limited to; asked outside any unit. */
  readonly catalog: Pick<CatalogReferences, 'activeBusinessActivities'>;
}

export { reviewerOf as adminOf, reviewFailure as registryFailure } from '../review/review.shared';

export function parseTypeId(raw: unknown): Id<'CertificationType'> | null {
  if (typeof raw !== 'string') return null;
  const parsed = parseId<'CertificationType'>(raw);
  return parsed.ok ? parsed.value : null;
}

export function parseRegistryIssuerId(raw: unknown): Id<'Issuer'> | null {
  if (typeof raw !== 'string') return null;
  const parsed = parseId<'Issuer'>(raw);
  return parsed.ok ? parsed.value : null;
}

export function parseProposalId(raw: unknown): Id<'RelaxationProposal'> | null {
  if (typeof raw !== 'string') return null;
  const parsed = parseId<'RelaxationProposal'>(raw);
  return parsed.ok ? parsed.value : null;
}

/** A row version as the client read it: a positive whole number in the column's range. */
export function versionIn(
  value: unknown,
): { ok: true; value: number } | { ok: false; error: ValidationFailure } {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 2_147_483_646) {
    return { ok: false, error: invalid('version', 'format').error };
  }
  return { ok: true, value };
}

export type Allowed =
  { readonly allowed: true } | { readonly allowed: false; readonly code: string };

/** The read shape of a pending relaxation (design 7.6), as the panel shows it. */
export interface RelaxationProposalView {
  readonly id: string;
  readonly subject: StoredProposal['subject'];
  readonly subjectId: string;
  readonly basedOnRevisionId: string | null;
  readonly proposedRevisionId: string | null;
  /** The display name waits for identity's R-11 read of admin names (open item). */
  readonly proposer: { readonly accountId: string };
  readonly proposedAt: string;
  readonly reason: ChangeReasonRead | null;
  readonly diff: readonly TypeRevisionDiffEntry[];
  readonly state: StoredProposal['state'];
  readonly decidedBy: { readonly accountId: string } | null;
  readonly decidedAt: string | null;
  readonly version: number;
  readonly actions: {
    readonly approve: Allowed;
    readonly reject: Allowed;
    readonly withdraw: Allowed;
  };
  /**
   * Set when the reader may approve their own proposal (the Market's rule is off): the action and
   * subject to ask a two-step code for. The approval then also takes a reason. Null otherwise.
   */
  readonly selfApproval: { readonly actionKey: string; readonly subject: string } | null;
}

function allowedFor(proposal: StoredProposal, action: ProposalAction, actor: string): Allowed {
  const answer = closeProposal(proposal, action, actor);
  return answer.ok ? { allowed: true } : { allowed: false, code: answer.error.code };
}

/**
 * Builds the view of a proposal. The change reason is opened here, outside any unit: from the
 * proposed revision for a type revision, from the proposal for a reactivation (design 3.7). The
 * actions are the closing rules for the reading admin (the edit key is the use case's to check:
 * the panel asks again on the action).
 */
export async function proposalView(
  deps: Pick<RegistryDependencies, 'cipher'>,
  market: MarketContext,
  proposal: StoredProposal,
  actorAccountId: string,
  revisions: {
    readonly based: StoredTypeRevision | null;
    readonly proposed: StoredTypeRevision | null;
  },
  /** The Market's type approval rule; left out, the proposer never approves (H1). */
  rule: TypeApprovalRule = DEFAULT_TYPE_APPROVAL_RULE,
): Promise<RelaxationProposalView> {
  const approval = approvalMode(proposal, actorAccountId, rule);
  let reason: ChangeReasonRead | null = null;
  if (proposal.subject === 'type-revision' && revisions.proposed !== null) {
    const { proposed } = revisions;
    reason =
      proposed.changeReasonCiphertext === null
        ? null
        : await deps.cipher.openChangeReason(market, proposed.id, proposed.changeReasonCiphertext);
  } else if (proposal.changeReasonCiphertext !== null) {
    reason = await deps.cipher.openChangeReason(
      market,
      proposal.id,
      proposal.changeReasonCiphertext,
    );
  }
  let diff: readonly TypeRevisionDiffEntry[] = [];
  if (proposal.subject === 'type-revision' && revisions.based !== null && revisions.proposed) {
    diff = typeRevisionDiff(revisions.based.content, revisions.proposed.content);
  } else if (proposal.subject === 'type-reactivation') {
    diff = [{ path: 'status', before: 'inactive', after: 'active', relaxes: true }];
  } else if (proposal.subject === 'issuer-reactivation') {
    diff = [{ path: 'state', before: 'closed-to-new', after: 'active', relaxes: true }];
  }
  return {
    id: proposal.id,
    subject: proposal.subject,
    subjectId: proposal.subjectId,
    basedOnRevisionId: proposal.basedOnRevisionId,
    proposedRevisionId: proposal.proposedRevisionId,
    proposer: { accountId: proposal.proposerAccountId },
    proposedAt: proposal.proposedAt.toString(),
    reason,
    diff,
    state: proposal.state,
    decidedBy:
      proposal.decidedByAccountId === null ? null : { accountId: proposal.decidedByAccountId },
    decidedAt: proposal.decidedAt === null ? null : proposal.decidedAt.toString(),
    version: proposal.version,
    actions: {
      approve: approval.ok ? { allowed: true } : { allowed: false, code: approval.error.code },
      reject: allowedFor(proposal, 'reject', actorAccountId),
      withdraw: allowedFor(proposal, 'withdraw', actorAccountId),
    },
    selfApproval:
      approval.ok && approval.value === 'single-admin'
        ? {
            actionKey: CERTIFICATION_TYPE_SELF_APPROVE_STEP_UP,
            subject: selfApprovalSubject(proposal),
          }
        : null,
  };
}

/** A refusal of a proposal action for a proposal that is not this subject's (or not found). */
export const PROPOSAL_NOT_FOUND = err({ code: 'proposal.not-found' } as const);

export type { ValidationFailure };
export { invalid };
