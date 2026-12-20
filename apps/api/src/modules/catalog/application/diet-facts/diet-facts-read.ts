import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type {
  CatalogUnavailable,
  OfferDietFacts,
  OfferDietFactsMap,
} from '../../contracts/catalog.facade';
import { dietFactsViewOf } from '../../domain/diet-facts';
import { fingerprintFactsOf, hasNoFoodFacts } from '../../domain/diet-review';
import { foodFactsHashOf } from '../diet-review/facts-hash';
import { parseOfferIds, type OfferSellUnitsFailure } from '../offers/offer-sell-units-request';
import type {
  DietFactsReader,
  DietFactsSource,
  FoodThresholdsReader,
  HandledAllergensReader,
} from '../ports/diet-facts';
import type { DietReviewSampler } from '../ports/diet-review';

export interface DietFactsInput {
  readonly offerIds: readonly string[];
}

export interface DietFactsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly dietFactsReader: DietFactsReader;
  readonly dietSampler: DietReviewSampler;
  readonly handledAllergens: HandledAllergensReader;
  readonly foodThresholds: FoodThresholdsReader;
}

export type DietFactsFailure = OfferSellUnitsFailure | CatalogUnavailable;

const logger = new Logger('DietFacts');

/**
 * The one query behind both `dietFacts` use cases (diet and allergen DA2). The request is checked
 * whole first; the catalog reads run in one read-only unit (ADR-0025); the sellers' shop level and
 * the thresholds are asked outside it (units do not nest). Fail closed: the shop level unavailable
 * or any fault is `catalog.unavailable` for the whole call. Logs hold codes and counts only.
 */
export async function readDietFacts(
  deps: DietFactsDependencies,
  context: CallContext,
  input: DietFactsInput,
): Promise<Result<OfferDietFactsMap, DietFactsFailure>> {
  const read = await readDietFactsWithSources(deps, context, input);
  return read.ok ? ok(read.value.facts) : read;
}

/** The diet facts and the published sources they were read from (the buyer's food panel, DA4). */
export interface DietFactsWithSources {
  readonly facts: OfferDietFactsMap;
  readonly sources: readonly DietFactsSource[];
}

/** {@link readDietFacts}, also answering the sources its facts were read from (same unit). */
export async function readDietFactsWithSources(
  deps: DietFactsDependencies,
  context: CallContext,
  input: DietFactsInput,
): Promise<Result<DietFactsWithSources, DietFactsFailure>> {
  const ids = parseOfferIds(input.offerIds);
  if (!ids.ok) return ids;
  if (ids.value.size === 0) return ok({ facts: new Map(), sources: [] });
  const { market } = context;
  try {
    const read = await deps.unitOfWork.run(
      market,
      async () => {
        const sources = await deps.dietFactsReader.sources(market, [...ids.value]);
        const facts = sources.map((source) => {
          const fingerprint = fingerprintFactsOf(source.attributeValues);
          return {
            source,
            fingerprint,
            hash: hasNoFoodFacts(fingerprint) ? null : foodFactsHashOf(fingerprint),
          };
        });
        const asked = facts.flatMap(({ source, hash }) =>
          hash === null ? [] : [{ productId: source.productId, factsHash: hash }],
        );
        const [states, offeredAllergens] = await Promise.all([
          deps.dietFactsReader.reviewStates(market, asked),
          deps.dietFactsReader.offeredAllergens(market),
        ]);
        return ok({ facts, states, offeredAllergens });
      },
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'catalog.unavailable' });
    const { facts, states, offeredAllergens } = read.value;
    const recorded = facts.filter(({ hash }) => hash !== null);
    const shopLevel =
      recorded.length === 0
        ? new Map<Id<'Seller'>, readonly string[]>()
        : await deps.handledAllergens.of(context, [
            ...new Set(recorded.map(({ source }) => source.sellerId)),
          ]);
    if (shopLevel === 'unavailable') {
      logger.warn({ msg: 'catalog.diet-facts', code: 'diet-facts.shop-level-unavailable' });
      return err({ code: 'catalog.unavailable' });
    }
    const thresholds = await deps.foodThresholds.thresholds(context);
    const answer = new Map<Id<'Offer'>, OfferDietFacts>();
    for (const { source, fingerprint, hash } of facts) {
      const state =
        hash === null
          ? undefined
          : states.find((row) => row.productId === source.productId && row.factsHash === hash);
      answer.set(
        source.offerId,
        dietFactsViewOf({
          facts: fingerprint,
          // A state the read did not answer counts as an open row (fail closed).
          review: state ?? { openRow: true, latestDecision: null },
          sampleBucket: hash === null ? null : bucketOf(deps, context, source.productId, hash),
          // A seller the sellers facade leaves out (no approved store revision) has no shop level:
          // its documented contract, not a failure (a failure is `unavailable` above).
          shopLevel: shopLevel.get(source.sellerId) ?? [],
          handling: source.handling,
          offeredAllergens,
          thresholds,
        }),
      );
    }
    return ok({ facts: answer, sources: facts.map(({ source }) => source) });
  } catch (error) {
    logger.warn({
      msg: 'catalog.diet-facts',
      code: 'diet-facts.failed',
      error: error instanceof Error ? error.name : 'unknown',
    });
    return err({ code: 'catalog.unavailable' });
  }
}

/** The sample draw; a sampler error is null, which counts as drawn (Hassan on PR 1962). */
function bucketOf(
  deps: DietFactsDependencies,
  context: CallContext,
  productId: Id<'Product'>,
  hash: string,
): number | null {
  try {
    return deps.dietSampler.bucketOf(context.market, productId, hash);
  } catch {
    return null;
  }
}
