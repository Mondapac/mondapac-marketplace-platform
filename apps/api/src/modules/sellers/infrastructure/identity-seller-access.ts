import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { SellerAccessContract } from '../../identity/contracts/seller-access.contract';
import {
  SellerAccountAccessRefused,
  type SellerAccountDirectory,
  type SellerAccessNow,
  type SellerAccessStateSource,
  type SellerAccountEntry,
  type SellerStateCounts,
} from '../application/ports/seller-account-directory';
import type {
  SellerAccessEraser,
  SellerStanding,
  SellerStandingReader,
} from '../application/ports/abandoned-applications';
import type { SellerApprovedSpansSource } from '../application/ports/seller-approved-spans';
import type { SellerAccessReader } from '../application/ports/seller-access-reader';
import type { AccessState } from '../domain/seller-status';

/**
 * {@link SellerAccessReader} on `identity`'s seller-access contract (ADR-0022 decision 2): one
 * id per call, the state code only (the instant of the change is dropped here). An id absent
 * from the answer is unknown. A refusal throws, so the caller fails closed.
 */
export class IdentitySellerAccess implements SellerAccessReader {
  constructor(private readonly identity: SellerAccessContract) {}

  async reapplyLimitReachedOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<boolean | null> {
    const result = await this.identity.ownAccessOf(context);
    if (!result.ok) throw refusal('ownAccessOf', result.error.code);
    // The status is the actor's own; an id that is not the actor's is unknown, never another's.
    return result.value.sellerId === sellerId ? result.value.reapplyLimitReached : null;
  }

  async reapply(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<'reapplied' | 'wrong-state' | 'limit' | 'denied'> {
    const result = await this.identity.reapplySellerAccess(context, sellerId);
    if (result.ok) return 'reapplied';
    switch (result.error.code) {
      case 'seller-access.wrong-state':
        return 'wrong-state';
      case 'seller-access.reapply-limit':
        return 'limit';
      case 'access.denied':
        return 'denied';
      default:
        throw new Error(`identity.reapplySellerAccess refused: ${result.error.code}`);
    }
  }

  async accessOf(context: CallContext, sellerId: Id<'Seller'>): Promise<AccessState | null> {
    const result = await this.identity.sellerAccessOf(context, [sellerId]);
    if (!result.ok) throw refusal('sellerAccessOf', result.error.code);
    const found = result.value.find((summary) => summary.sellerId === sellerId);
    return found === undefined ? null : found.state;
  }

  async accessOfMany(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, AccessState>> {
    if (sellerIds.length === 0) return new Map();
    const result = await this.identity.sellerAccessOf(context, sellerIds);
    if (!result.ok) throw refusal('sellerAccessOf', result.error.code);
    return new Map(result.value.map((summary) => [summary.sellerId, summary.state]));
  }
}

/**
 * {@link SellerAccessEraser} on the same contract (sellers design R-9). `erased`, `already-erased` and
 * an unknown seller all mean that nothing is left to erase.
 */
export class IdentitySellerAccessEraser implements SellerAccessEraser {
  constructor(private readonly identity: SellerAccessContract) {}

  async accountsOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<readonly Id<'Account'>[]> {
    const result = await this.identity.sellerMemberAccounts(context, sellerId);
    if (!result.ok) throw refusal('sellerMemberAccounts', result.error.code);
    return result.value;
  }

  async erase(context: CallContext, sellerId: Id<'Seller'>): Promise<'done' | 'not-erasable'> {
    const result = await this.identity.eraseSellerAccess(context, sellerId);
    if (result.ok || result.error.code === 'seller.unknown') return 'done';
    if (result.error.code === 'seller-access.not-erasable') return 'not-erasable';
    throw new Error(`identity.eraseSellerAccess refused: ${result.error.code}`);
  }
}

/** {@link SellerStandingReader} on the same contract; an id absent from the answer is unknown. */
export class IdentitySellerStanding implements SellerStandingReader {
  constructor(private readonly identity: SellerAccessContract) {}

  async standingsOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, SellerStanding>> {
    if (sellerIds.length === 0) return new Map();
    const result = await this.identity.sellerLastActivity(context, sellerIds);
    if (!result.ok) throw refusal('sellerLastActivity', result.error.code);
    return new Map(
      result.value.map(({ sellerId, state, lastActivityAt }) => [
        sellerId,
        { state, lastActivityAt },
      ]),
    );
  }
}

/**
 * {@link SellerAccountDirectory} on `identity`'s seller-access contract (`sellerAccountSummaries`
 * and `sellerIdsByState`; slice 6b). The owner's account id is dropped here: the list shows the
 * name and the address only. A refusal throws, so the caller fails closed.
 */
export class IdentitySellerAccountDirectory implements SellerAccountDirectory {
  constructor(private readonly identity: SellerAccessContract) {}

  async accountsOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, SellerAccountEntry>> {
    if (sellerIds.length === 0) return new Map();
    const result = await this.identity.sellerAccountSummaries(context, sellerIds);
    if (!result.ok) throw refusal('sellerAccountSummaries', result.error.code);
    return new Map(
      result.value.map((summary): [Id<'Seller'>, SellerAccountEntry] => [
        summary.sellerId,
        {
          state: summary.state,
          reapplyLimitReached: summary.reapplyLimitReached,
          owner:
            summary.owner === null
              ? null
              : { displayName: summary.owner.displayName, email: summary.owner.email },
        },
      ]),
    );
  }

  async idsByState(
    context: CallContext,
    query: {
      readonly state: AccessState | null;
      readonly before: Id<'Seller'> | null;
      readonly limit: number;
      readonly reapplyLimitReached: boolean | null;
    },
  ): Promise<{
    readonly sellerIds: readonly Id<'Seller'>[];
    readonly next: Id<'Seller'> | null;
    readonly counts: SellerStateCounts;
    readonly rejectedLimitReached: number;
  }> {
    const result = await this.identity.sellerIdsByState(context, query);
    if (!result.ok) throw refusal('sellerIdsByState', result.error.code);
    return result.value;
  }
}

/** {@link SellerAccessStateSource} over the same contract, with the caller's context unchanged. */
export class IdentitySellerAccessStates implements SellerAccessStateSource {
  constructor(private readonly identity: SellerAccessContract) {}

  async statesNotRejected(
    context: CallContext,
  ): Promise<ReadonlyMap<Id<'Seller'>, SellerAccessNow>> {
    const result = await this.identity.sellerAccessStates(context);
    if (!result.ok) throw refusal('sellerAccessStates', result.error.code);
    return new Map(
      result.value.map(({ sellerId, state, stateChangedAt }) => [
        sellerId,
        { state, since: stateChangedAt },
      ]),
    );
  }
}

/** {@link SellerApprovedSpansSource} over the same contract. */
export class IdentitySellerApprovedSpans implements SellerApprovedSpansSource {
  constructor(private readonly identity: SellerAccessContract) {}

  async approvedSpansOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
    from: Temporal.Instant,
  ) {
    const result = await this.identity.sellerApprovedSpansOf(context, sellerIds, from);
    if (!result.ok) throw refusal('sellerApprovedSpansOf', result.error.code);
    return result.value;
  }
}

/** A refusal of the actor is told apart from a failure, so the caller answers 403, not 503. */
function refusal(call: string, code: string): Error {
  const message = `identity.${call} refused: ${code}`;
  return code === 'access.denied' ? new SellerAccountAccessRefused(message) : new Error(message);
}
