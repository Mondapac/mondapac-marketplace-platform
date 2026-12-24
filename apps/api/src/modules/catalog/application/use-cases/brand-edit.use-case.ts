import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { ContentFilter } from '../../../../platform/content-filter/content-filter';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_EDIT } from '../../contracts/permissions';
import { BrandEditedAudit } from '../../domain/audit';
import { isBrandSlug, parseBrandContent, type BrandRefusal } from '../../domain/brand';
import { brandChanges } from '../brands/brand-changes';
import { renamedLikeAnother, type NearDuplicate } from '../brands/brand-name-check';
import {
  adminAccountOf,
  brandIdOf,
  closedInput,
  invalid,
  invalidFields,
  versionOf,
  viewOf,
  type BrandView,
  type ValidationFailure,
} from '../brands/brand-views';
import { wrongBrandPictures } from '../brands/brand-pictures';
import type { BrandImageStore } from '../ports/brand-image.store';
import type { BrandRepository } from '../ports/brand.repository';

export interface BrandEditInput {
  readonly brandId?: unknown;
  /** The version the admin saw. */
  readonly version?: unknown;
  readonly name?: unknown;
  /** Optional; changes the slug of a draft only. */
  readonly slug?: unknown;
  readonly summary?: unknown;
  readonly originCountry?: unknown;
  readonly logoImageId?: unknown;
  readonly logoAlt?: unknown;
  readonly headerImageId?: unknown;
}

export type BrandEditFailure =
  | BrandRefusal
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'brand.not-found' }
  | { readonly code: 'brand.slug-taken' }
  | NearDuplicate
  | { readonly code: 'conflict.stale' }
  | ValidationFailure;

export interface BrandEditDependencies {
  /** The uploaded brand pictures: a newly named logo or header must be one, of its slot. */
  readonly brandImages: BrandImageStore;
  /** The Market's content filter: public text with a blocked term is refused. */
  readonly contentFilter: ContentFilter;
  readonly unitOfWork: UnitOfWork;
  readonly brands: BrandRepository;
  readonly clock: Clock;
  readonly audit: AuditWriter;
}

const EDIT_KEYS = [
  'brandId',
  'version',
  'name',
  'slug',
  'summary',
  'originCountry',
  'logoImageId',
  'logoAlt',
  'headerImageId',
] as const;

/**
 * `brand.edit` (catalog brand package): an admin replaces the content of a draft or active brand.
 * Rule: the key `catalog.brand.edit` and the admin population. The request is the whole content (a
 * field left out is cleared) and the version the admin saw; a later version is `conflict.stale`. A
 * new name whose key matches another brand is `brand.near-duplicate`. The slug changes only while
 * the brand is a draft (`brand.slug-locked`): a public URL stays. An archived brand is final. The
 * search texts and translations stay as they are (`brand.page-save` changes them); a new header
 * picture starts with its focus point at the centre.
 */
export class BrandEdit extends UseCase<
  BrandEditInput,
  { readonly brand: BrandView },
  BrandEditFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.brand-edit',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_EDIT.key] },
  };

  readonly #logger = new Logger('BrandEdit');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandEditDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BrandEditInput,
  ): Promise<Result<{ readonly brand: BrandView }, BrandEditFailure>> {
    const result = await this.#edit(context, input);
    this.#logger.log({
      msg: 'catalog.brand-edit',
      code: result.ok ? 'edited' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #edit(
    context: CallContext,
    input: BrandEditInput,
  ): Promise<Result<{ readonly brand: BrandView }, BrandEditFailure>> {
    if (adminAccountOf(context) === null) return err({ code: 'access.denied' });
    const body = closedInput(input, EDIT_KEYS);
    if (!body.ok) return body;
    const id = brandIdOf(body.value['brandId'], 'brandId');
    if (!id.ok) return err({ code: 'brand.not-found' });
    const version = versionOf(body.value['version']);
    if (!version.ok) return version;
    const content = parseBrandContent(body.value, (text) =>
      this.deps.contentFilter.isBlocked(context.market, text),
    );
    if (!content.ok) return invalidFields(content.error);
    const slug = body.value['slug'];
    if (slug !== undefined && slug !== null && !isBrandSlug(slug)) return invalid('slug', 'format');
    const { market } = context;
    const { brands } = this.deps;

    try {
      return await this.deps.unitOfWork.run<{ readonly brand: BrandView }, BrandEditFailure>(
        market,
        async () => {
          const found = await brands.findById(market, id.value);
          if (found === null) return err({ code: 'brand.not-found' } as const);
          if (found.state.version !== version.value)
            return err({ code: 'conflict.stale' } as const);
          const twin = await renamedLikeAnother(brands, market, found.state, content.value.name);
          if (twin !== null) return err(twin);
          const pictures = await wrongBrandPictures(
            this.deps.brandImages,
            market,
            content.value,
            found.state,
          );
          if (pictures !== null) return err(pictures);
          const next = found.edit({
            content: content.value,
            ...(typeof slug === 'string' ? { slug } : {}),
            now: this.deps.clock.now(),
          });
          if (!next.ok) return err(next.error);
          const saved = await brands.save(market, next.value);
          if (saved !== null) return err({ code: saved } as const);
          const before = found.state;
          const after = next.value.state;
          await this.deps.audit.record(
            context,
            BrandEditedAudit.entry(after.id, {
              before: { status: before.status },
              after: {
                status: after.status,
                ...brandChanges(before, after),
                textsChanged: false,
              },
            }),
          );
          return ok({ brand: viewOf(next.value.state) });
        },
      );
    } catch (error) {
      if (error instanceof StaleAggregateError) return err({ code: 'conflict.stale' });
      throw error;
    }
  }
}
