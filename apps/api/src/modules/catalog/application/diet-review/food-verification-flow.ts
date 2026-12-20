import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { fingerprintFactsOf, hasNoFoodFacts } from '../../domain/diet-review';
import {
  foodVerificationDueAt,
  verifiedByConfirm,
  type FoodVerificationSource,
  type FoodVerificationState,
} from '../../domain/food-verification';
import { foodFactsHashOf } from './facts-hash';
import type { DietReviewSourceReader, FoodVerificationRepository } from '../ports/diet-review';

/**
 * The "last verified" read and the confirmation of a product's food facts (diet and allergen DA2
 * part 4), shared by the seller's routes (own SELLER products) and the admin's (PLATFORM products).
 * The caller's use case checks the actor and names the owner it may act for; a product of another
 * owner, another Market, not published or without food facts is the same `not-found`.
 */

export interface FoodVerificationView {
  /** The fingerprint of the facts the product shows now: what a confirmation names. */
  readonly factsHash: string;
  /** When the current facts were last verified; null when no verification is recorded yet. */
  readonly verifiedAt: string | null;
  readonly source: FoodVerificationSource | null;
  /** When the yearly confirmation is due; null with `verifiedAt`. */
  readonly dueAt: string | null;
  /** The confirmation is due now (or no verification is recorded for the current facts). */
  readonly due: boolean;
}

export type FoodVerificationFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'catalog.product-not-found' }
  | { readonly code: 'catalog.food-facts-changed' }
  | { readonly code: 'conflict.retry' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };

export interface FoodVerificationDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly dietSources: DietReviewSourceReader;
  readonly foodVerifications: FoodVerificationRepository;
  readonly clock: Clock;
}

/** Whose products the caller may read and confirm: one seller's, or the platform's. */
export type FoodFactsOwner = { readonly sellerId: Id<'Seller'> } | { readonly platform: true };

const ATTEMPTS = 3;

function viewOf(
  factsHash: string,
  stored: FoodVerificationState | null,
  now: ReturnType<Clock['now']>,
): FoodVerificationView {
  // A row of older facts does not verify the current ones (the intake has not run yet).
  const current = stored !== null && stored.factsHash === factsHash ? stored : null;
  if (current === null) {
    return { factsHash, verifiedAt: null, source: null, dueAt: null, due: true };
  }
  const dueAt = foodVerificationDueAt(current.verifiedAt);
  return {
    factsHash,
    verifiedAt: current.verifiedAt.toString(),
    source: current.source,
    dueAt: dueAt.toString(),
    due: dueAt.epochMilliseconds <= now.epochMilliseconds,
  };
}

function productIdOf(input: unknown): Result<Id<'Product'>, FoodVerificationFailure> {
  const value = (input as { readonly productId?: unknown } | null)?.productId;
  const parsed = typeof value === 'string' ? parseId<'Product'>(value) : null;
  if (parsed === null || !parsed.ok) {
    return err({ code: 'validation.failed', fields: [{ path: 'productId', code: 'format' }] });
  }
  return ok(parsed.value);
}

const mine = (owner: FoodFactsOwner, ownerSellerId: Id<'Seller'> | null): boolean =>
  'platform' in owner ? ownerSellerId === null : ownerSellerId === owner.sellerId;

/** The "last verified" state of the product's current food facts. */
export async function readFoodVerification(
  deps: FoodVerificationDependencies,
  context: CallContext,
  owner: FoodFactsOwner,
  input: unknown,
): Promise<Result<FoodVerificationView, FoodVerificationFailure>> {
  const productId = productIdOf(input);
  if (!productId.ok) return productId;
  const { market } = context;
  const now = deps.clock.now();
  return deps.unitOfWork.run<FoodVerificationView, FoodVerificationFailure>(
    market,
    async () => {
      const source = await deps.dietSources.published(market, productId.value);
      if (source === null || !mine(owner, source.ownerSellerId)) {
        return err({ code: 'catalog.product-not-found' } as const);
      }
      const facts = fingerprintFactsOf(source.attributeValues);
      if (hasNoFoodFacts(facts)) return err({ code: 'catalog.product-not-found' } as const);
      const stored = await deps.foodVerifications.find(market, productId.value);
      return ok(viewOf(foodFactsHashOf(facts), stored, now));
    },
    { readOnly: true },
  );
}

/**
 * The owner confirms the food facts the product shows now ("Still correct?"): `factsHash` names
 * them, so a confirmation of facts that changed since the page was read is refused
 * (`catalog.food-facts-changed`). Sets the date to now and starts the year again.
 */
export async function confirmFoodFacts(
  deps: FoodVerificationDependencies,
  context: CallContext,
  owner: FoodFactsOwner,
  accountId: Id<'Account'>,
  input: unknown,
): Promise<Result<FoodVerificationView, FoodVerificationFailure>> {
  const productId = productIdOf(input);
  if (!productId.ok) return productId;
  const factsHash = (input as { readonly factsHash?: unknown }).factsHash;
  if (typeof factsHash !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(factsHash)) {
    return err({ code: 'validation.failed', fields: [{ path: 'factsHash', code: 'format' }] });
  }
  const { market } = context;
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    try {
      return await deps.unitOfWork.run<FoodVerificationView, FoodVerificationFailure>(
        market,
        async () => {
          const source = await deps.dietSources.published(market, productId.value);
          if (source === null || !mine(owner, source.ownerSellerId)) {
            return err({ code: 'catalog.product-not-found' } as const);
          }
          const facts = fingerprintFactsOf(source.attributeValues);
          if (hasNoFoodFacts(facts)) return err({ code: 'catalog.product-not-found' } as const);
          const hash = foodFactsHashOf(facts);
          if (hash !== factsHash) return err({ code: 'catalog.food-facts-changed' } as const);
          const now = deps.clock.now();
          const stored = await deps.foodVerifications.find(market, productId.value);
          const next = verifiedByConfirm(stored, {
            marketId: market.marketId,
            productId: productId.value,
            factsHash: hash,
            accountId,
            now,
          });
          if (!(await deps.foodVerifications.save(market, next))) {
            throw new StaleAggregateError('food-verification', productId.value);
          }
          return ok(viewOf(hash, next, now));
        },
      );
    } catch (error) {
      if (!(error instanceof StaleAggregateError)) throw error;
    }
  }
  return err({ code: 'conflict.retry' });
}
