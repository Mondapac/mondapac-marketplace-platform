import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { signUpCookieSeconds } from '../../domain/seller-sign-up-request';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { SellerSignUpRequestRepository } from '../ports/seller-sign-up-request.repository';
import type { SellerSignUpSecrets } from '../ports/seller-sign-up-secrets';

export interface OpenSellerSignUpInput {
  /** The reference of the URL fragment, posted by the seller panel's code page. */
  readonly reference: string;
}

export interface OpenSellerSignUpOutput {
  readonly code: 'seller-sign-up.opened';
  /** For the cookie only: never a body or a log. */
  readonly browserToken: string;
  readonly cookieSeconds: number;
  /** The address as typed, for "we sent a code to ..." on the code page. */
  readonly email: string;
  /** Seconds the code still works. */
  readonly expiresInSeconds: number;
  /** Seconds until a new code may be asked for; 0 when it may now. */
  readonly resendAfterSeconds: number;
}

export type OpenSellerSignUpFailure =
  /** Unknown, used, replaced or expired: one answer. The person starts again. */
  { readonly code: 'reference.rejected' } | { readonly code: 'access.unavailable' };

export interface OpenSellerSignUpDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sellerSignUps: SellerSignUpRequestRepository;
  readonly sellerSignUpSecrets: SellerSignUpSecrets;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
}

/**
 * The seller panel swaps the reference for this browser's cookie (ADR-0071 decision 6). Rule
 * `anonymous`. One guarded statement clears the reference and stores the hash of a new browser
 * token, so of two posts of one reference exactly one gets the cookie, and the code works only in
 * that browser. The reference lives as long as the first code.
 */
export class OpenSellerSignUp extends UseCase<
  OpenSellerSignUpInput,
  OpenSellerSignUpOutput,
  OpenSellerSignUpFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.open-seller-sign-up',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('OpenSellerSignUp');

  constructor(
    gate: UseCaseGate,
    private readonly deps: OpenSellerSignUpDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: OpenSellerSignUpInput,
  ): Promise<Result<OpenSellerSignUpOutput, OpenSellerSignUpFailure>> {
    const { market } = context;
    const { sellerSignUps, sellerSignUpSecrets } = this.deps;
    const policy = this.deps.policy.sellerSignUpCodePolicy(market);
    if (policy === null) return err({ code: 'access.unavailable' });
    const referenceHash = sellerSignUpSecrets.referenceHashOf(input.reference);
    if (referenceHash === null) return err({ code: 'reference.rejected' });
    const issued = sellerSignUpSecrets.issueBrowserToken();
    const now = this.deps.clock.now();
    try {
      const run = await this.deps.unitOfWork.run(market, async () =>
        ok(
          (await sellerSignUps.open(market, referenceHash, issued.tokenHash, now))
            ? await sellerSignUps.findByBrowserTokenHash(market, issued.tokenHash)
            : null,
        ),
      );
      if (!run.ok) return err({ code: 'access.unavailable' });
      const request = run.value;
      if (request === null) return err({ code: 'reference.rejected' });
      const seconds = (from: typeof now, to: typeof now): number =>
        Math.max(0, Math.ceil(from.until(to).total({ unit: 'seconds' })));
      return ok({
        code: 'seller-sign-up.opened',
        browserToken: issued.token,
        cookieSeconds: signUpCookieSeconds(policy),
        email: request.emailTyped,
        expiresInSeconds: seconds(now, request.expiresAt),
        resendAfterSeconds: seconds(now, request.createdAt.add({ seconds: policy.resendSeconds })),
      });
    } catch {
      this.#logger.warn({
        msg: 'identity.open-seller-sign-up.unit-unavailable',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'access.unavailable' });
    }
  }
}
