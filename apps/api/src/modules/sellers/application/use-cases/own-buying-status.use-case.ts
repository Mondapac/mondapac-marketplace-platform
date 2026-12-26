import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { BuyingClosedReason } from '../../domain/buying-gate';
import { readBuyingGate, type BuyingGateDependencies } from '../buying-gate/read-buying-gate';
import { sellerActorOf } from '../draft/draft-support';

/** What the seller panel tells the seller about its own tax registration and buying. */
export type OwnBuyingStatusView =
  | { readonly state: 'open'; readonly reason: null; readonly closesAt: null }
  /** Open, and it closes at `closesAt` unless the difference with the register is settled. */
  | { readonly state: 'closing'; readonly reason: null; readonly closesAt: Temporal.Instant }
  | { readonly state: 'closed'; readonly reason: BuyingClosedReason; readonly closesAt: null };

export type OwnBuyingStatusFailure =
  { readonly code: 'access.denied' } | { readonly code: 'sellers.unavailable' };

const OPEN: OwnBuyingStatusView = { state: 'open', reason: null, closesAt: null };

/**
 * `sellers.own-buying-status` (ADR-0073 decision 3.7; tax section PR 0.6): why buyers cannot buy from
 * the acting seller now, for the notice in its panel. Rule `own-resources`, approved sellers only; the
 * seller is the actor's. Live, never the state of the last sweep. Always open while the Market does
 * not enforce the gate, so nobody is told about a rule that is not in force.
 */
export class OwnBuyingStatus extends UseCase<
  Record<string, never>,
  OwnBuyingStatusView,
  OwnBuyingStatusFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.own-buying-status',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('OwnBuyingStatus');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BuyingGateDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<OwnBuyingStatusView, OwnBuyingStatusFailure>> {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    try {
      if (!this.deps.buyingGatePolicy.enforced(context.market)) return ok(OPEN);
      const gate = await readBuyingGate(this.deps, context, [owner.sellerId]);
      const answer = gate.get(owner.sellerId)!;
      if (answer.reason !== null) {
        return ok({ state: 'closed', reason: answer.reason, closesAt: null });
      }
      return ok(
        answer.closesAt === null
          ? OPEN
          : { state: 'closing', reason: null, closesAt: answer.closesAt },
      );
    } catch (error) {
      this.#logger.error({
        msg: 'sellers.own-buying-status.read-failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'sellers.unavailable' });
    }
  }
}
