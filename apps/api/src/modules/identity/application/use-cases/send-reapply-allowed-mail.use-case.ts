import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { AccountRepository } from '../ports/account.repository';
import type { IdentityMailComposer } from '../ports/identity-mails';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { LinkTargets } from '../ports/link-secrets';
import type { RoleGrantReader } from '../ports/role-grant-reader';
import type { SellerAccessRepository } from '../ports/seller-access.repository';
import type { SellerMembershipRepository } from '../ports/seller-team.repository';
import { readSellerPeople } from '../sellers/seller-owner';

/** One delivery of `identity.seller-access-reapply-allowed.v1`. */
export interface SendReapplyAllowedMailInput {
  readonly delivery: EventDelivery;
  readonly sellerId: Id;
}

export type ReapplyAllowedMailSkipped =
  /** The seller applied again, was approved or erased before this delivery. */
  'access.superseded' | 'owner.none' | 'account.disabled' | 'account.unverified';

export type SendReapplyAllowedMailOutput =
  | { readonly code: 'reapply-allowed-mail.sent' }
  | { readonly code: 'reapply-allowed-mail.skipped'; readonly reason: ReapplyAllowedMailSkipped }
  | { readonly code: 'reapply-allowed-mail.already-handled' };

export interface SendReapplyAllowedMailDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sellerAccess: SellerAccessRepository;
  readonly memberships: SellerMembershipRepository;
  readonly grants: RoleGrantReader;
  readonly accounts: AccountRepository;
  readonly targets: LinkTargets;
  readonly composer: IdentityMailComposer;
  readonly transport: MailTransport;
  readonly policy: IdentityMarketPolicy;
}

/**
 * E23 "You can apply again" (sellers design R-7), to the Seller Owner only, in the order of
 * `SendSellerAccessMail`: a read-only unit, the mail outside any unit, then the inbox mark (at
 * least once). Nothing is sent when the seller can no longer use what the mail offers. The admin's
 * reason is an internal note: it is neither read here nor in the mail.
 */
export class SendReapplyAllowedMail extends UseCase<
  SendReapplyAllowedMailInput,
  SendReapplyAllowedMailOutput,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.send-reapply-allowed-mail',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendReapplyAllowedMail');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SendReapplyAllowedMailDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SendReapplyAllowedMailInput,
  ): Promise<Result<SendReapplyAllowedMailOutput, { readonly code: 'access.denied' }>> {
    const { market } = context;
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { unitOfWork, policy } = this.deps;
    const sellerId = input.sellerId as Id<'Seller'>;

    const loaded = await unitOfWork.run(
      market,
      async () => {
        const access = await this.deps.sellerAccess.findById(market, sellerId);
        const { owner } = await readSellerPeople(this.deps, market, sellerId);
        return ok({ access, owner });
      },
      { readOnly: true },
    );
    if (!loaded.ok) throw new Error('send-reapply-allowed-mail: the read unit failed');
    const { access, owner } = loaded.value;
    const limit = policy.sellerReapplyLimit(market);

    let reason: ReapplyAllowedMailSkipped | null = null;
    if (access === null || limit === null || !access.canReapply(limit)) {
      reason = 'access.superseded';
    } else if (owner === null) reason = 'owner.none';
    else if (owner.state.status !== 'active') reason = 'account.disabled';
    else if (!owner.isEmailVerified) reason = 'account.unverified';

    if (reason === null && owner !== null) {
      const url = this.deps.targets.target(market, 'seller', 'sign-in');
      if (url === null) {
        throw new Error(`send-reapply-allowed-mail: no seller sign-in page in ${market.marketId}`);
      }
      const composed = await this.deps.composer.compose(market, {
        template: 'seller-reapply-allowed',
        population: 'seller',
        url,
      });
      await this.deps.transport.send({
        ...composed,
        to: owner.state.email.typed,
        from: policy.mailSender(market),
        marketId: market.marketId,
      });
    }

    const marked = await unitOfWork.runOnce(market, input.delivery, () =>
      Promise.resolve(ok(undefined)),
    );
    if (!marked.ok) throw new Error('send-reapply-allowed-mail: the inbox unit failed');
    const output: SendReapplyAllowedMailOutput = !marked.value.handled
      ? { code: 'reapply-allowed-mail.already-handled' }
      : reason === null
        ? { code: 'reapply-allowed-mail.sent' }
        : { code: 'reapply-allowed-mail.skipped', reason };
    this.#logger.log({
      msg: `identity.${output.code}`,
      ...(reason === null ? {} : { reason }),
      sellerId: input.sellerId,
      eventId: input.delivery.eventId,
      attempt: input.delivery.attempt,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok(output);
  }
}
