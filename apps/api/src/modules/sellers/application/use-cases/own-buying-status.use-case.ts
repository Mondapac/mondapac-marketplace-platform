import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { BuyingClosedReason } from '../../domain/buying-gate';
import { readBuyingGate, type BuyingGateDependencies } from '../buying-gate/read-buying-gate';
import { sellerActorOf } from '../draft/draft-support';

/** What the seller panel tells the seller about its own tax registration and buying. */
export type OwnBuyingStatusView =
  | {
      readonly state: 'open';
      readonly reason: null;
      readonly settleBy: null;
      readonly overdue: false;
      readonly closes: false;
    }
  /** Open, and the register contradicts its answer. */
  | {
      readonly state: 'warning';
      readonly reason: null;
      readonly settleBy: Temporal.Instant;
      readonly overdue: boolean;
      /** Buying closes at `settleBy`; false: the difference only warns, also after it. */
      readonly closes: boolean;
    }
  | {
      readonly state: 'closed';
      readonly reason: BuyingClosedReason;
      readonly settleBy: null;
      readonly overdue: false;
      readonly closes: false;
    };

export type OwnBuyingStatusFailure =
  { readonly code: 'access.denied' } | { readonly code: 'sellers.unavailable' };

const OPEN: OwnBuyingStatusView = {
  state: 'open',
  reason: null,
  settleBy: null,
  overdue: false,
  closes: false,
};

const NOT_ASKED = { isOpen: () => Promise.resolve(false) };

/**
 * `sellers.own-buying-status` (ADR-0073 decision 3.7; tax section PR 0.6): why buyers cannot buy from
 * the acting seller now, for the notice in its panel. Rule `own-resources`, approved sellers only; the
 * seller is the actor's. Live, never the state of the last sweep. Never `closed` while the Market does
 * not enforce the gate, so nobody is told about a rule that is not in force. The warning about a
 * difference with the register does not wait for that switch (decision 3.8).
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
    whenActingAs: 'allow',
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
      const rule = await this.deps.buyingGatePolicy.read(context);
      const { enforced } = rule;
      // The adviser's topic only closes, so a warning never depends on reading it.
      const deps = enforced ? this.deps : { ...this.deps, unregisteredTopic: NOT_ASKED };
      const gate = await readBuyingGate(deps, context, [owner.sellerId], rule);
      const { reason, difference, differenceCloses } = gate.get(owner.sellerId)!;
      if (enforced && reason !== null) {
        return ok({ state: 'closed', reason, settleBy: null, overdue: false, closes: false });
      }
      return ok(
        difference === null
          ? OPEN
          : { state: 'warning', reason: null, ...difference, closes: enforced && differenceCloses },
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
