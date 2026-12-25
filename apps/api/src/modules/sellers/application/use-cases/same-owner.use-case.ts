import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type {
  BusinessMatch,
  BusinessMatchFailure,
} from '../../contracts/sellers-business-match.facade';
import type { BusinessFileContent } from '../../domain/business-file-revision';
import { looksLikeOneOwner } from '../../domain/owner-match';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { RevisionContentSealer } from '../ports/revision-content-sealer';

export interface SameOwnerInput {
  readonly first: Id<'Seller'>;
  readonly second: Id<'Seller'>;
}

export interface SameOwnerDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly revisions: BusinessFileRevisionRepository;
  readonly sealer: RevisionContentSealer;
}

/**
 * `sellers.same-owner`: whether the approved files of two shops look like one owner's, for the shop
 * referral of marketing (R16; marketing plan PR 3.6). Rule `system`. The files are opened and
 * compared here; only the answer leaves, and nothing of them is logged.
 */
export class SameOwner extends UseCase<SameOwnerInput, BusinessMatch, BusinessMatchFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.same-owner',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SameOwnerDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { first, second }: SameOwnerInput,
  ): Promise<Result<BusinessMatch, BusinessMatchFailure>> {
    if (![first, second].every((id) => typeof id === 'string' && parseId(id).ok)) {
      return err({ code: 'validation.failed' });
    }
    if (first === second) return ok('same');
    try {
      const [mine, theirs] = [
        await this.contentOf(context, first),
        await this.contentOf(context, second),
      ];
      if (mine === null || theirs === null) return ok('unknown');
      return ok(looksLikeOneOwner(mine, theirs) ? 'same' : 'different');
    } catch {
      // The key service or the store did not answer: asked again at the next check.
      return err({ code: 'sellers.unavailable' });
    }
  }

  /** The approved content; null when there is none or its key was destroyed. */
  private async contentOf(
    { market }: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<BusinessFileContent | null> {
    const { unitOfWork, revisions, sealer } = this.deps;
    const read = await unitOfWork.run(
      market,
      async () => {
        const revision = await revisions.findApproved(market, sellerId);
        return ok(revision && (await revisions.readSealedContent(market, sellerId, revision.id)));
      },
      { readOnly: true },
    );
    if (!read.ok) throw new Error('same-owner: not read');
    if (read.value === null) return null;
    const opened = await sealer.open(market, sellerId, read.value);
    return opened.ok ? opened.value : null;
  }
}
