import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { SellerSignUpSwitch } from '../../../../platform/market-config/seller-sign-up-switch';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { parseEmailAddress } from '../../domain/email-address';
import { newCodeAllowed, signUpCookieSeconds } from '../../domain/seller-sign-up-request';
import type { SellerSignUpSecrets } from '../ports/seller-sign-up-secrets';
import {
  requestSignUpCode,
  type RequestSignUpCodeDependencies,
} from '../seller-sign-up/request-code';

export interface ResendSellerSignUpCodeInput {
  /** The browser token of this browser's sign-up cookie; null when it sent none. */
  readonly browserToken: string | null;
  /** The IPv4 address or the IPv6 /64 of the client (ADR-0037 resolver): the `mail.origin` key. */
  readonly origin: string;
}

export interface ResendSellerSignUpCodeOutput {
  readonly code: 'seller-sign-up.code-sent';
  readonly expiresInSeconds: number;
  readonly resendAfterSeconds: number;
  /** The cookie keeps its value and starts this lifetime again. */
  readonly cookieSeconds: number;
}

export type ResendSellerSignUpCodeFailure =
  | { readonly code: 'seller-sign-up.closed' }
  /** No open request for this browser: the person starts again. */
  | { readonly code: 'code.expired' }
  | { readonly code: 'access.unavailable' };

export interface ResendSellerSignUpCodeDependencies extends RequestSignUpCodeDependencies {
  readonly sellerSignUpSecrets: SellerSignUpSecrets;
  readonly signUpSwitch: SellerSignUpSwitch;
}

/**
 * "Send a new code" on the seller panel's code page (ADR-0071 decision 6). Rule `anonymous`. Only
 * the browser that opened the request may ask, for the name and address the request holds; it keeps
 * its cookie. The new request replaces the old one, so the older code stops working. Every limit of
 * the first code applies; held by one of them, nothing changes and the answer is the same.
 */
export class ResendSellerSignUpCode extends UseCase<
  ResendSellerSignUpCodeInput,
  ResendSellerSignUpCodeOutput,
  ResendSellerSignUpCodeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.resend-seller-sign-up-code',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('ResendSellerSignUpCode');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ResendSellerSignUpCodeDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ResendSellerSignUpCodeInput,
  ): Promise<Result<ResendSellerSignUpCodeOutput, ResendSellerSignUpCodeFailure>> {
    const { market } = context;
    if (!(await this.deps.signUpSwitch.isOpen(context))) {
      return err({ code: 'seller-sign-up.closed' });
    }
    const policy = this.deps.policy.sellerSignUpCodePolicy(market);
    if (policy === null) return err({ code: 'access.unavailable' });
    const hash =
      input.browserToken === null
        ? null
        : this.deps.sellerSignUpSecrets.browserTokenHashOf(input.browserToken);
    if (hash === null) return err({ code: 'code.expired' });
    try {
      const read = await this.deps.unitOfWork.run(
        market,
        async () => ok(await this.deps.sellerSignUps.findByBrowserTokenHash(market, hash)),
        { readOnly: true },
      );
      if (!read.ok) return err({ code: 'access.unavailable' });
      const request = read.value;
      if (request === null || !newCodeAllowed(request, policy, this.deps.clock.now())) {
        return err({ code: 'code.expired' });
      }
      const email = parseEmailAddress(request.emailTyped);
      if (!email.ok) throw new Error('a stored address does not parse');
      const outcome = await requestSignUpCode(this.deps, this.#logger, context, policy, {
        email: email.value,
        displayName: request.displayName,
        origin: input.origin,
        holder: { kind: 'browser', hash },
      });
      this.#logger.log({
        msg: 'identity.resend-seller-sign-up-code',
        outcome,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      if (outcome === 'gone') return err({ code: 'code.expired' });
    } catch {
      this.#logger.warn({
        msg: 'identity.resend-seller-sign-up-code.unavailable',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'access.unavailable' });
    }
    return ok({
      code: 'seller-sign-up.code-sent',
      expiresInSeconds: policy.challenge.lifetimeSeconds,
      resendAfterSeconds: policy.resendSeconds,
      cookieSeconds: signUpCookieSeconds(policy),
    });
  }
}
