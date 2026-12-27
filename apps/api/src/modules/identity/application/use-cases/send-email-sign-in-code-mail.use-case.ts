import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EmailSignInCode } from '../../domain/email-sign-in-code';
import type { PageLanguage } from '../../domain/page-language';
import type { EmailCodes } from '../ports/email-code-secrets';
import type { EmailSignInCodeRepository } from '../ports/email-sign-in-code.repository';
import type { IdentityMailComposer } from '../ports/identity-mails';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';

/** One delivery of `identity.email-sign-in-code-requested.v1` or `v2`. */
export interface SendEmailSignInCodeMailInput {
  readonly delivery: EventDelivery;
  readonly codeId: Id;
  /** The language of the page the mail was asked from; absent for the Market's. */
  readonly language?: PageLanguage;
}

/** Why no mail went: a code, for the log line. */
export type EmailCodeMailSkipped = 'request.gone' | 'request.mailed' | 'request.ended';

export type SendEmailSignInCodeMailOutput =
  | { readonly code: 'email-code-mail.sent'; readonly stored: boolean }
  | { readonly code: 'email-code-mail.skipped'; readonly reason: EmailCodeMailSkipped }
  | { readonly code: 'email-code-mail.already-handled' };

export type SendEmailSignInCodeMailFailure = { readonly code: 'access.denied' };

export interface SendEmailSignInCodeMailDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly emailSignInCodes: EmailSignInCodeRepository;
  readonly emailCodes: EmailCodes;
  readonly composer: IdentityMailComposer;
  readonly transport: MailTransport;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
}

/**
 * Identity's mail handler for a requested sign-in code (buyer sign-in phase 1). Rule `system`:
 * it runs in the worker, as the Market's system actor, from the subscription
 * `identity.email-sign-in-code-mail`. The order of the link mail (identity design 9):
 *
 * 1. A read-only unit loads the request. Nothing is sent when it is gone (replaced by a newer
 *    request, or purged), already mailed, verified or expired.
 * 2. Outside any unit: the code is minted, the mail rendered in the page's language and sent to
 *    the address as typed. A failed send throws; the delivery comes due again.
 * 3. `runOnce`: the inbox row, then the keyed hash is stored if the request is still unmailed
 *    and open, and the delivery is marked delivered. If that unit fails after the send, the retry
 *    mails a new code and the first one never works: mail is at least once.
 *
 * The code exists only in memory and in the mail; no log line holds it or the address.
 */
export class SendEmailSignInCodeMail extends UseCase<
  SendEmailSignInCodeMailInput,
  SendEmailSignInCodeMailOutput,
  SendEmailSignInCodeMailFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.send-email-sign-in-code-mail',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendEmailSignInCodeMail');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SendEmailSignInCodeMailDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SendEmailSignInCodeMailInput,
  ): Promise<Result<SendEmailSignInCodeMailOutput, SendEmailSignInCodeMailFailure>> {
    const { market } = context;
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { unitOfWork, emailSignInCodes, clock } = this.deps;
    const codeId = input.codeId as Id<'EmailSignInCode'>;
    const policy = this.deps.policy.emailCodePolicy(market);
    if (policy === null) {
      // Retried, then dead-lettered with an alert: never dropped silently.
      throw new Error(`send-email-sign-in-code-mail: no email-code policy in ${market.marketId}`);
    }

    const loaded = await unitOfWork.run(
      market,
      async () => ok(await emailSignInCodes.findById(market, codeId)),
      { readOnly: true },
    );
    if (!loaded.ok) throw new Error('send-email-sign-in-code-mail: the read unit failed');
    const request = loaded.value;
    const skipped = this.skipReason(request, clock.now());
    if (skipped !== null) {
      const marked = await unitOfWork.runOnce(market, input.delivery, () =>
        Promise.resolve(ok(undefined)),
      );
      this.log(context, input, 'identity.email-code-mail.skipped', { reason: skipped });
      if (!marked.ok) throw new Error('send-email-sign-in-code-mail: the inbox unit failed');
      return ok(
        marked.value.handled
          ? { code: 'email-code-mail.skipped', reason: skipped }
          : { code: 'email-code-mail.already-handled' },
      );
    }

    const minted = this.deps.emailCodes.mint(market, codeId);
    const composed = await this.deps.composer.compose(
      market,
      {
        template: 'sign-in-code',
        population: 'customer',
        code: minted.code,
        lifetimeMinutes: Math.max(1, Math.round(policy.challenge.lifetimeSeconds / 60)),
        requestedAt: request!.createdAt,
      },
      // The page's, never an account's: a difference would show that the address has one.
      { context, language: input.language ?? null },
    );
    await this.deps.transport.send({
      ...composed,
      to: request!.emailTyped,
      from: this.deps.policy.mailSender(market),
      marketId: market.marketId,
    });

    const stored = await unitOfWork.runOnce(market, input.delivery, async () =>
      ok(await emailSignInCodes.storeCode(market, codeId, minted.codeHash, clock.now())),
    );
    if (!stored.ok) throw new Error('send-email-sign-in-code-mail: the store unit failed');
    if (!stored.value.handled) {
      this.log(context, input, 'identity.email-code-mail.already-handled', {});
      return ok({ code: 'email-code-mail.already-handled' });
    }
    this.log(context, input, 'identity.email-code-mail.sent', { stored: stored.value.value });
    return ok({ code: 'email-code-mail.sent', stored: stored.value.value });
  }

  private skipReason(
    request: EmailSignInCode | null,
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
    input: SendEmailSignInCodeMailInput,
    msg: string,
    fields: Record<string, string | boolean>,
  ): void {
    this.#logger.log({
      msg,
      codeId: input.codeId,
      eventId: input.delivery.eventId,
      attempt: input.delivery.attempt,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
      ...fields,
    });
  }
}
