import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { SellerSignUpSwitch } from '../../../../platform/market-config/seller-sign-up-switch';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { parseDisplayName } from '../../domain/display-name';
import { parseEmailAddress } from '../../domain/email-address';
import type { SellerSignUpSecrets } from '../ports/seller-sign-up-secrets';
import {
  requestSignUpCode,
  type RequestSignUpCodeDependencies,
} from '../seller-sign-up/request-code';
import type { FieldProblem } from './register-customer.use-case';

export interface RequestSellerSignUpInput {
  readonly displayName: string;
  readonly email: string;
  /** The IPv4 address or the IPv6 /64 of the client (ADR-0037 resolver): the `mail.origin` key. */
  readonly origin: string;
}

/** The one answer for every address (ADR-0071 decision 6). */
export interface RequestSellerSignUpOutput {
  readonly code: 'seller-sign-up.code-sent';
  /** For the URL fragment of the seller panel's code page only; never logged. */
  readonly reference: string;
  readonly expiresInSeconds: number;
  readonly resendAfterSeconds: number;
}

export type RequestSellerSignUpFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | { readonly code: 'seller-sign-up.closed' }
  | { readonly code: 'access.unavailable' };

export interface RequestSellerSignUpDependencies extends RequestSignUpCodeDependencies {
  readonly sellerSignUpSecrets: SellerSignUpSecrets;
  readonly signUpSwitch: SellerSignUpSwitch;
}

/**
 * A name and an email on the public seller sign-up page (ADR-0071 decision 6). Rule `anonymous`. It
 * creates a request, not an account, and never reads whether the address has one: the answer, the
 * mail and the work are the same for every address. The switch is asked first, before anything is
 * checked, counted or read.
 *
 * The reference in the answer opens the request once, on the seller panel (`OpenSellerSignUp`). A
 * request that a limit held answers with a reference of the same form that opens nothing.
 */
export class RequestSellerSignUp extends UseCase<
  RequestSellerSignUpInput,
  RequestSellerSignUpOutput,
  RequestSellerSignUpFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.request-seller-sign-up',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('RequestSellerSignUp');

  constructor(
    gate: UseCaseGate,
    private readonly deps: RequestSellerSignUpDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: RequestSellerSignUpInput,
  ): Promise<Result<RequestSellerSignUpOutput, RequestSellerSignUpFailure>> {
    const { market } = context;
    if (!(await this.deps.signUpSwitch.isOpen(context))) {
      return err({ code: 'seller-sign-up.closed' });
    }
    const fields: FieldProblem[] = [];
    const displayName = parseDisplayName(input.displayName);
    if (!displayName.ok) fields.push({ path: 'displayName', code: displayName.error.rule });
    const email = parseEmailAddress(input.email);
    if (!email.ok) fields.push({ path: 'email', code: 'format' });
    if (!displayName.ok || !email.ok) return err({ code: 'validation.failed', fields });

    const policy = this.deps.policy.sellerSignUpCodePolicy(market);
    if (policy === null || this.deps.policy.sessionLifetime(market, 'seller') === null) {
      this.log('unavailable', context);
      return err({ code: 'access.unavailable' });
    }
    const issued = this.deps.sellerSignUpSecrets.issueReference();
    try {
      const outcome = await requestSignUpCode(this.deps, this.#logger, context, policy, {
        email: email.value,
        displayName: displayName.value,
        origin: input.origin,
        holder: { kind: 'reference', hash: issued.referenceHash },
      });
      this.log(outcome, context);
    } catch {
      this.log('unavailable', context);
      return err({ code: 'access.unavailable' });
    }
    return ok({
      code: 'seller-sign-up.code-sent',
      reference: issued.reference,
      expiresInSeconds: policy.challenge.lifetimeSeconds,
      resendAfterSeconds: policy.resendSeconds,
    });
  }

  /** Codes only: never the name, the address or the reference (P 12.3). */
  private log(outcome: string, context: CallContext): void {
    this.#logger.log({
      msg: 'identity.request-seller-sign-up',
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
