import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { ListProgramChoices } from '../application/use-cases/list-program-choices.use-case';
import type { ReadOwnEntitlements } from '../application/use-cases/read-own-entitlements.use-case';
import type { ReadPreviewProgram } from '../application/use-cases/read-preview-program.use-case';
import type { ReadPublicProgram } from '../application/use-cases/read-public-program.use-case';
import type { ReadSellerEntitlements } from '../application/use-cases/read-seller-entitlements.use-case';
import {
  emptyEntitlements,
  type MembershipsFacade,
  type PreviewProgram,
  type ProgramChoice,
  type PublicProgram,
  type SellerEntitlements,
} from '../contracts/memberships.facade';

/**
 * {@link MembershipsFacade} over `memberships.read-own-entitlements` and
 * `memberships.read-seller-entitlements`. A refused call answers like an unreadable store: the
 * default plan and no entitlement (own: null for a caller that is not a seller), and no program.
 */
export class MembershipsFacadeImplementation implements MembershipsFacade {
  constructor(
    private readonly own: ReadOwnEntitlements,
    private readonly ofSeller: ReadSellerEntitlements,
    private readonly program: ReadPublicProgram,
    private readonly preview: ReadPreviewProgram,
    private readonly choices: ListProgramChoices,
  ) {}

  async ownEntitlements(context: CallContext): Promise<SellerEntitlements | null> {
    const result = await this.own.execute(context, {});
    if (result.ok) return result.value;
    const actor = context.actor;
    return actor.kind === 'authenticated' && actor.sellerId !== null
      ? emptyEntitlements(actor.sellerId)
      : null;
  }

  async sellerEntitlements(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<SellerEntitlements> {
    const result = await this.ofSeller.execute(context, { sellerId });
    return result.ok ? result.value : emptyEntitlements(sellerId);
  }

  async publicProgram(
    context: CallContext,
    programId: string,
    language: string | null,
  ): Promise<PublicProgram | null> {
    const result = await this.program.execute(context, { programId, language });
    return result.ok ? result.value : null;
  }

  async previewProgram(
    context: CallContext,
    admin: { readonly accountId: Id<'Account'>; readonly sessionId: Id<'Session'> },
    programId: string,
    language: string | null,
  ): Promise<PreviewProgram | null> {
    const result = await this.preview.execute(context, { admin, programId, language });
    return result.ok ? result.value : null;
  }

  async programChoices(context: CallContext): Promise<readonly ProgramChoice[] | null> {
    const result = await this.choices.execute(context, {});
    return result.ok ? result.value : null;
  }
}
