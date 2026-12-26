import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SellerSignUpRequest } from '../../domain/seller-sign-up-request';
import type { IdentityMailComposer } from '../ports/identity-mails';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { SellerSignUpRequestRepository } from '../ports/seller-sign-up-request.repository';
import type { SellerSignUpSecrets } from '../ports/seller-sign-up-secrets';
import type { EmailCodeMailSkipped } from './send-email-sign-in-code-mail.use-case';

/** One delivery of `identity.seller-sign-up-code-requested.v1`. */
export interface SendSellerSignUpCodeMailInput {
  readonly delivery: EventDelivery;
  readonly requestId: Id;
}

export type SendSellerSignUpCodeMailOutput =
  | { readonly code: 'email-code-mail.sent'; readonly stored: boolean }
  | { readonly code: 'email-code-mail.skipped'; readonly reason: EmailCodeMailSkipped }
  | { readonly code: 'email-code-mail.already-handled' };

export type SendSellerSignUpCodeMailFailure = { readonly code: 'access.denied' };

export interface SendSellerSignUpCodeMailDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sellerSignUps: SellerSignUpRequestRepository;
  readonly sellerSignUpSecrets: SellerSignUpSecrets;
  readonly composer: IdentityMailComposer;
  readonly transport: MailTransport;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
}

/**
 * Identity's mail handler for a seller sign-up code (ADR-0071 decision 6). Rule `system`. The steps
 * are those of `SendEmailSignInCodeMail`: a read-only unit loads the request, and nothing goes when
 * it is gone, mailed or ended; outside any unit the code is minted and mailed; `runOnce` stores its
 * keyed hash. A failed send throws and comes due again; mail is at least once, and only the last
 * code works. The mail is the same for every address, with a code and no link.
 *
 * The code exists only in memory and in the mail; no log line holds it or the address.
 */
export class SendSellerSignUpCodeMail extends UseCase<
  SendSellerSignUpCodeMailInput,
  SendSellerSignUpCodeMailOutput,
  SendSellerSignUpCodeMailFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.send-seller-sign-up-code-mail',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendSellerSignUpCodeMail');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SendSellerSignUpCodeMailDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SendSellerSignUpCodeMailInput,
  ): Promise<Result<SendSellerSignUpCodeMailOutput, SendSellerSignUpCodeMailFailure>> {
    const { market } = context;
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { unitOfWork, sellerSignUps, clock } = this.deps;
    const requestId = input.requestId as Id<'SellerSignUpRequest'>;
    const policy = this.deps.policy.sellerSignUpCodePolicy(market);
    if (policy === null) {
      // Retried, then dead-lettered with an alert: never dropped silently.
      throw new Error(
        `send-seller-sign-up-code-mail: no seller sign-up code policy in ${market.marketId}`,
      );
    }

    const loaded = await unitOfWork.run(
      market,
      async () => ok(await sellerSignUps.findById(market, requestId)),
      { readOnly: true },
    );
    if (!loaded.ok) throw new Error('send-seller-sign-up-code-mail: the read unit failed');
    const request = loaded.value;
    const skipped = this.skipReason(request, clock.now());
    if (skipped !== null) {
      const marked = await unitOfWork.runOnce(market, input.delivery, () =>
        Promise.resolve(ok(undefined)),
      );
      this.log(context, input, 'identity.seller-sign-up-code-mail.skipped', { reason: skipped });
      if (!marked.ok) throw new Error('send-seller-sign-up-code-mail: the inbox unit failed');
      return ok(
        marked.value.handled
          ? { code: 'email-code-mail.skipped', reason: skipped }
          : { code: 'email-code-mail.already-handled' },
      );
    }

    const minted = this.deps.sellerSignUpSecrets.mint(market, requestId);
    const composed = this.deps.composer.compose(market, {
      template: 'seller-sign-up-code',
      population: 'seller',
      code: minted.code,
      lifetimeMinutes: Math.max(1, Math.round(policy.challenge.lifetimeSeconds / 60)),
      requestedAt: request!.createdAt,
    });
    await this.deps.transport.send({
      mail: composed.mail,
      to: request!.emailTyped,
      from: this.deps.policy.mailSender(market),
      subject: composed.subject,
      text: composed.text,
      family: composed.family,
      marketId: market.marketId,
    });

    const stored = await unitOfWork.runOnce(market, input.delivery, async () =>
      ok(await sellerSignUps.storeCode(market, requestId, minted.codeHash, clock.now())),
    );
    if (!stored.ok) throw new Error('send-seller-sign-up-code-mail: the store unit failed');
    if (!stored.value.handled) {
      this.log(context, input, 'identity.seller-sign-up-code-mail.already-handled', {});
      return ok({ code: 'email-code-mail.already-handled' });
    }
    this.log(context, input, 'identity.seller-sign-up-code-mail.sent', {
      stored: stored.value.value,
    });
    return ok({ code: 'email-code-mail.sent', stored: stored.value.value });
  }

  private skipReason(
    request: SellerSignUpRequest | null,
    now: Temporal.Instant,
  ): EmailCodeMailSkipped | null {
    if (request === null) return 'request.gone';
    if (request.mailed) return 'request.mailed';
    if (request.verifiedAt !== null || Temporal.Instant.compare(now, request.expiresAt) >= 0) {
      return 'request.ended';
    }
    return null;
  }

  /** Ids and codes only: never the address or the code (P 12.3). */
  private log(
    context: CallContext,
    input: SendSellerSignUpCodeMailInput,
    msg: string,
    fields: Record<string, string | boolean>,
  ): void {
    this.#logger.log({
      msg,
      requestId: input.requestId,
      eventId: input.delivery.eventId,
      attempt: input.delivery.attempt,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
      ...fields,
    });
  }
}
