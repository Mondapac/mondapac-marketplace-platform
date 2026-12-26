import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  MAX_SELLER_SIGN_UPS_PAGE,
  type SellerSignUpPage,
  type SellerSignUpPageStart,
} from '../../contracts/seller-sign-up-journeys.facade';
import type { SellerSignUpJourneyRepository } from '../ports/seller-sign-up-journey.repository';

interface Input {
  readonly since: Temporal.Instant;
  readonly after: SellerSignUpPageStart | null;
}

export interface SellerSignUpsStartedSinceDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sellerSignUpJourneys: SellerSignUpJourneyRepository;
}

/**
 * `identity.seller-sign-ups-started-since` (seller sign-up 4.2): one page of how far seller sign-ups
 * got. Rule `system`: only reporting's hourly job reads it (`SellerSignUpJourneysFacade`). One
 * read-only unit; nothing is logged.
 */
export class SellerSignUpsStartedSince extends UseCase<Input, SellerSignUpPage, never> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.seller-sign-ups-started-since',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerSignUpsStartedSinceDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    { market }: CallContext,
    { since, after }: Input,
  ): Promise<Result<SellerSignUpPage, never>> {
    return this.deps.unitOfWork.run<SellerSignUpPage, never>(
      market,
      async () => {
        const rows = await this.deps.sellerSignUpJourneys.startedSince(
          market,
          since,
          after,
          MAX_SELLER_SIGN_UPS_PAGE + 1,
        );
        const items = rows.slice(0, MAX_SELLER_SIGN_UPS_PAGE);
        const last = rows.length > items.length ? items[items.length - 1] : undefined;
        return ok({
          items,
          next: last === undefined ? null : { startedAt: last.startedAt, signUpId: last.signUpId },
        });
      },
      { readOnly: true },
    );
  }
}
