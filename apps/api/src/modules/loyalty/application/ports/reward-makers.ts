import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { RewardBenefit, RewardKind } from '../../domain/rewards';

export type BenefitOf<K extends RewardKind> = Extract<RewardBenefit, { readonly kind: K }>;

/** The reward to make. */
export interface RewardOrder<K extends RewardKind = RewardKind> {
  /** One reward per redemption, whatever happens: the key at the owner is built from this id. */
  readonly redemptionId: Id<'LoyaltyRedemption'>;
  readonly accountId: Id<'Account'>;
  readonly currency: string;
  readonly benefit: BenefitOf<K>;
}

export interface MakeRefusal {
  /** `false`: no reward was made for this redemption and none will be, so the points can go back. */
  readonly retry: boolean;
  /** For the log only. */
  readonly code: string;
}

/**
 * Makes the rewards of one kind in the module that owns them. Bound at start by a module of its own
 * per kind (`LoyaltyCreditRewardModule` is the model); a kind nobody binds is not available.
 */
export interface RewardMaker<K extends RewardKind = RewardKind> {
  /**
   * Which of these rewards could be made now, in their order. Asked with the BUYER's context, for the
   * list and before points are taken. When it cannot be told: false.
   */
  offered(context: CallContext, benefits: readonly BenefitOf<K>[]): Promise<readonly boolean[]>;
  /**
   * Makes the reward, or answers the one made before under the same redemption, with the id of what was
   * made. Asked with the SYSTEM context, outside any unit, and again after an unclear answer, also
   * days later. So the owner looks its key up FIRST, before any check that may have changed since
   * (switched off, over a limit, plan retired, account closed): a refusal with `retry: false` for a
   * reward that was made gives the buyer both. A fault or an unknown answer is thrown or `retry: true`.
   */
  make(
    context: CallContext,
    order: RewardOrder<K>,
  ): Promise<Result<{ readonly madeId: string }, MakeRefusal>>;
}

export interface RewardMakers {
  /** Null: nobody makes this kind. */
  of(kind: RewardKind): RewardMaker | null;
}

export const REWARD_MAKERS = Symbol('REWARD_MAKERS');
