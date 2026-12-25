import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  MAX_OWN_REWARD_SOURCES,
  type OwnCommissionReward,
} from '../../contracts/commission-payouts-rewards.facade';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import type { RewardFailure } from '../reward-flow';
import { isActingAs } from '../step-up';

type Input = { readonly kind?: unknown; readonly sourceIds?: unknown };

type Dependencies = Pick<CommissionPayoutsDependencies, 'unitOfWork' | 'rewards'>;

/** What the use case does once admitted; refuses every caller but a shop as itself. */
export async function viewOwnCommissionRewards(
  deps: Dependencies,
  context: CallContext,
  input: Input,
): Promise<Result<readonly OwnCommissionReward[], RewardFailure>> {
  const { actor, market } = context;
  if (
    actor.kind !== 'authenticated' ||
    actor.population !== 'seller' ||
    actor.sellerId === null ||
    isActingAs(context)
  ) {
    return err({ code: 'access.denied' });
  }
  const { kind, sourceIds } = input ?? {};
  if (
    kind !== 'SELLER_REFERRAL' ||
    !Array.isArray(sourceIds) ||
    sourceIds.length > MAX_OWN_REWARD_SOURCES ||
    !sourceIds.every((id: unknown) => typeof id === 'string' && parseId(id).ok)
  ) {
    return err({ code: 'validation.failed' });
  }
  const { sellerId } = actor;
  return deps.unitOfWork.run<readonly OwnCommissionReward[], RewardFailure>(
    market,
    async () => {
      const rewards = await deps.rewards.ofSeller(market, sellerId, kind, sourceIds as Id[]);
      return ok(
        rewards
          .filter((reward) => reward.cancelledAt === null)
          .map((reward) => ({
            sourceId: reward.sourceId,
            kind: reward.kind,
            rateBps: reward.rateBps,
            capMinor: reward.capMinor,
            usedMinor: reward.takenMinor,
            currency: reward.currency,
            startsAt: reward.startsAt,
            endsAt: reward.endsAt,
          })),
      );
    },
    { readOnly: true },
  );
}

/**
 * `commission-payouts.view-own-commission-rewards` (marketing plan PR 3.8): what the caller's own
 * shop has from these sources, for the page of the module that gave it. No route of its own.
 */
export class ViewOwnCommissionRewards extends UseCase<
  Input,
  readonly OwnCommissionReward[],
  RewardFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.view-own-commission-rewards',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Dependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return viewOwnCommissionRewards(this.deps, context, input);
  }
}
