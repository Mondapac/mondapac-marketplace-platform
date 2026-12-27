import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { AccountRepository } from '../ports/account.repository';
import type { CreditConfirmationCodes } from '../ports/credit-confirmation-secrets';
import type { CreditConfirmationRepository } from '../ports/credit-confirmation.repository';
import type { IdentityMailComposer } from '../ports/identity-mails';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';

/** One delivery of `identity.credit-confirmation-requested.v1`. */
export interface SendCreditConfirmationMailInput {
  readonly delivery: EventDelivery;
  readonly codeId: Id;
}

export type SendCreditConfirmationMailOutput = {
  readonly code: 'credit-code-mail.sent' | 'credit-code-mail.skipped';
};

export type SendCreditConfirmationMailFailure = { readonly code: 'access.denied' };

export interface SendCreditConfirmationMailDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly creditConfirmations: CreditConfirmationRepository;
  readonly creditCodes: CreditConfirmationCodes;
  readonly composer: IdentityMailComposer;
  readonly transport: MailTransport;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
}

/**
 * Mints and mails the credit confirmation code (marketing 3.1e). Rule `system`: run by
 * identity's own subscription. The same order as the sign-in code mail: read (nothing goes for a
 * request that is gone, mailed or expired, or an account that is disabled), send outside any
 * unit, then store the keyed hash once per delivery. The address is read from the account at the
 * send, so it is always the current, verified one. A failed send throws and is delivered again;
 * a lost store means the retry mails a new code. No log line holds the code or the address.
 */
export class SendCreditConfirmationMail extends UseCase<
  SendCreditConfirmationMailInput,
  SendCreditConfirmationMailOutput,
  SendCreditConfirmationMailFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.send-credit-confirmation-mail',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendCreditConfirmationMail');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SendCreditConfirmationMailDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SendCreditConfirmationMailInput,
  ): Promise<Result<SendCreditConfirmationMailOutput, SendCreditConfirmationMailFailure>> {
    const { market } = context;
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { unitOfWork, accounts, creditConfirmations, clock } = this.deps;
    const codeId = input.codeId as Id<'CreditConfirmationCode'>;

    const loaded = await unitOfWork.run(
      market,
      async () => {
        const request = await creditConfirmations.findById(market, codeId);
        if (
          request === null ||
          request.mailed ||
          Temporal.Instant.compare(clock.now(), request.expiresAt) >= 0
        ) {
          return ok(null);
        }
        const account = await accounts.findById(market, request.accountId);
        return ok(
          account === null || account.state.status !== 'active' || !account.isEmailVerified
            ? null
            : {
                request,
                to: account.state.email.typed,
                language: account.state.locale ?? null,
              },
        );
      },
      { readOnly: true },
    );
    if (!loaded.ok) throw new Error('send-credit-confirmation-mail: the read unit failed');
    // Switched off since the request: the code would open nothing, so none is mailed.
    const policy = this.deps.policy.creditConfirmationPolicy(market);
    if (loaded.value === null || policy === null) {
      const marked = await unitOfWork.runOnce(market, input.delivery, () =>
        Promise.resolve(ok(undefined)),
      );
      if (!marked.ok) throw new Error('send-credit-confirmation-mail: the inbox unit failed');
      return this.done(context, input, 'credit-code-mail.skipped');
    }
    const { request, to, language } = loaded.value;

    const minted = this.deps.creditCodes.mint(market, codeId);
    const composed = await this.deps.composer.compose(
      market,
      {
        template: 'credit-confirmation-code',
        population: 'customer',
        code: minted.code,
        lifetimeMinutes: Math.max(1, Math.round(policy.code.challenge.lifetimeSeconds / 60)),
        requestedAt: request.createdAt,
      },
      { context, language },
    );
    await this.deps.transport.send({
      ...composed,
      to,
      from: this.deps.policy.mailSender(market),
      marketId: market.marketId,
    });
    const stored = await unitOfWork.runOnce(market, input.delivery, async () =>
      ok(await creditConfirmations.storeCode(market, codeId, minted.codeHash, clock.now())),
    );
    if (!stored.ok) throw new Error('send-credit-confirmation-mail: the store unit failed');
    return this.done(context, input, 'credit-code-mail.sent');
  }

  private done(
    context: CallContext,
    input: SendCreditConfirmationMailInput,
    code: SendCreditConfirmationMailOutput['code'],
  ): Result<SendCreditConfirmationMailOutput, never> {
    this.#logger.log({
      msg: 'identity.credit-confirmation-mail',
      outcome: code,
      codeId: input.codeId,
      eventId: input.delivery.eventId,
      attempt: input.delivery.attempt,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return ok({ code });
  }
}
