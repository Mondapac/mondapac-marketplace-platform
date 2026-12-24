import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_READ } from '../../contracts/permissions';
import type { BrandSimilarity } from '../../domain/brand-similarity';
import {
  SIMILAR_BRANDS_SHOWN,
  similarBrandsAmong,
  spellingsToCompare,
} from '../brands/brand-similar';
import { adminAccountOf, brandIdOf } from '../brands/brand-views';
import type { BrandReader } from '../ports/brand.reader';

export interface BrandSimilarInput {
  readonly brandId?: unknown;
}

export interface BrandSimilarOutput {
  /** The nearest first, at most {@link SIMILAR_BRANDS_SHOWN}. */
  readonly items: readonly {
    readonly id: string;
    readonly slug: string;
    readonly name: string;
    readonly logoImageId: string | null;
    readonly logoAlt: string | null;
    /** Published products of this Market with the brand, as the Brands list counts them. */
    readonly productCount: number;
    readonly similarity: BrandSimilarity;
    /** For `close-spelling`: 1 or 2; null otherwise. */
    readonly lettersApart: number | null;
    /** The other spelling that is similar, when it is nearer than the name. */
    readonly matchedAlias: string | null;
  }[];
  /** All similar brands, the ones past `items` included. */
  readonly total: number;
}

export type BrandSimilarFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'brand.not-found' };

export interface BrandSimilarDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brandReader: BrandReader;
}

/**
 * `brand.similar` (brands upgrade PR 4.1, design section 7): the active brands whose name or other
 * spelling is similar to this brand's name, for the card an admin sees when deciding on a seller's
 * proposal. The brand may have any status and is never in its own list. A hint only: merging stays
 * the admin's own step. A malformed id is `brand.not-found`, like an unknown one. Read-only. Rule:
 * the key `catalog.brand.read` and the admin population.
 */
export class BrandSimilar extends UseCase<
  BrandSimilarInput,
  BrandSimilarOutput,
  BrandSimilarFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.brand-similar',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_READ.key] },
  };

  readonly #logger = new Logger('BrandSimilar');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandSimilarDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BrandSimilarInput,
  ): Promise<Result<BrandSimilarOutput, BrandSimilarFailure>> {
    const result = await this.#read(context, input);
    this.#logger.log({
      msg: 'catalog.brand-similar',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #read(
    context: CallContext,
    input: BrandSimilarInput,
  ): Promise<Result<BrandSimilarOutput, BrandSimilarFailure>> {
    if (adminAccountOf(context) === null) return err({ code: 'access.denied' });
    const id = brandIdOf(input?.brandId, 'brandId');
    if (!id.ok) return err({ code: 'brand.not-found' });
    const { market } = context;
    const { brandReader } = this.deps;
    const read = await this.deps.unitOfWork.run(
      market,
      async () => {
        const brand = (await brandReader.byIds(market, [id.value]))[0];
        if (brand === undefined) return ok(null);
        const { byBrand, capped } = await similarBrandsAmong(
          await spellingsToCompare(brandReader, market, [brand]),
          [brand],
        );
        const similar = byBrand.get(brand.id) ?? [];
        const shown = similar.slice(0, SIMILAR_BRANDS_SHOWN);
        const ids = shown.map((row) => row.id);
        const states = new Map((await brandReader.byIds(market, ids)).map((row) => [row.id, row]));
        const stats = await brandReader.rowStats(market, ids);
        return ok({ shown, states, stats, total: similar.length, capped });
      },
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    if (read.value === null) return err({ code: 'brand.not-found' });
    const { shown, states, stats, total, capped } = read.value;
    if (capped) this.#logger.warn({ msg: 'catalog.similar-brands-capped' });
    return ok({
      items: shown.flatMap((row) => {
        const state = states.get(row.id);
        if (state === undefined) return [];
        return [
          {
            id: row.id,
            slug: state.slug,
            name: row.name,
            logoImageId: state.logoImageId,
            logoAlt: state.logoAlt,
            productCount: stats.get(row.id)?.productCount ?? 0,
            similarity: row.similarity,
            lettersApart: row.lettersApart,
            matchedAlias: row.matchedAlias,
          },
        ];
      }),
      total,
    });
  }
}
