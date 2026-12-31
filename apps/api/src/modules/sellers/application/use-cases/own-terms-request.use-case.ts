import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { sellerActorOf } from '../draft/draft-support';
import {
  latestTermsRequest,
  termsRequestViewOf,
  type TermsRequestReadDependencies,
  type TermsRequestView,
} from '../terms-request/read-terms-request';

export type OwnTermsRequestFailure =
  { readonly code: 'access.denied' } | { readonly code: 'sellers.unavailable' };

/**
 * `sellers.own-terms-request` (lawyer's answer 10): whether the acting seller is asked to accept a new
 * version of the Seller terms, until when, and whether its sales are stopped. Rule `own-resources`,
 * approved sellers only, every member: the page tells the staff to ask the owner.
 */
export class OwnTermsRequest extends UseCase<
  Record<string, never>,
  TermsRequestView,
  OwnTermsRequestFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.own-terms-request',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
    whenActingAs: 'allow',
  };

  readonly #logger = new Logger('OwnTermsRequest');

  constructor(
    gate: UseCaseGate,
    private readonly deps: TermsRequestReadDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<TermsRequestView, OwnTermsRequestFailure>> {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    try {
      const latest = await latestTermsRequest(this.deps, context.market, owner.sellerId);
      return ok(await termsRequestViewOf(this.deps, context, latest));
    } catch (error) {
      this.#logger.error({
        msg: 'sellers.own-terms-request.read-failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'sellers.unavailable' });
    }
  }
}

export type { TermsRequestView } from '../terms-request/read-terms-request';
