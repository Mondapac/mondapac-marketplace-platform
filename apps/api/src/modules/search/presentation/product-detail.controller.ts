import { Controller, Get, Header, HttpException, Logger, Param, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { CallContext, Money, Result } from '@mondapac/shared-kernel';
import { ACCESS_DENIED_STATUS, type AccessDenied } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import {
  ViewProductDetail,
  type ProductDetail,
  type ProductDetailFailure,
} from '../application/use-cases/view-product-detail.use-case';
import { ProductDetailBody, ProductDetailSpecificationValueBody } from './search.dto';

const fail = (status: number, code: string, details?: object): HttpException =>
  new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);

const money = (value: Money) => ({ amount: value.amount.toString(), currency: value.currency });

/** The query string: `language` only, once, as text; any other key is `validation.failed` (400). */
function languageOf(query: Record<string, unknown>): string | undefined {
  const fields = Object.keys(query)
    .filter((key) => key !== 'language')
    .sort()
    .slice(0, 10)
    .map((key) => ({
      path: Array.from(key).slice(0, 64).join('').replace(/\p{C}/gu, '�'),
      code: 'unknown-field',
    }));
  const language = query['language'];
  if (language !== undefined && typeof language !== 'string') {
    fields.push({ path: 'language', code: 'type' });
  }
  if (fields.length > 0) throw fail(400, 'validation.failed', { fields });
  return language as string | undefined;
}

/**
 * The storefront's product page data (storefront reads package). No session is read: the actor is
 * the Market's anonymous actor and the Market is the request's. In the default rate-limit class
 * (per origin). `no-store`, like search: every answer is re-checked against catalog and sellers.
 */
@ApiTags('search')
@RoutePopulation('customer')
@Controller('search')
export class ProductDetailController {
  readonly #logger = new Logger('ProductDetailController');

  constructor(private readonly detail: ViewProductDetail) {}

  @Get('product-detail/:productId')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Product page (public)',
    description:
      'No session needed. The published product text and categories and its sellable Offers, ' +
      'lowest unit price first, and the public photos of the product (ids and sizes; the storefront builds the photo URLs by code). Each Offer lists its priced Variants with the buyer price (Money: ' +
      'minor units as a string and the currency), the public stock state (never the exact count) ' +
      'the seller public store name, logo and minimum order, and its certification badges (decided live by certification; empty when none). Only Offers that are sellable now and ' +
      'whose seller may sell are returned. `language`: the attribute names and values ' +
      '(specifications, variant types, options and Variant labels) come in it, each one falling ' +
      "back to the Market's default; the product's own texts do not change. Nothing else is accepted.",
  })
  @ApiParam({ name: 'productId', format: 'uuid' })
  @ApiQuery({
    name: 'language',
    required: false,
    description: "The buyer's language code (fa, ar…); absent: the Market's default.",
  })
  @ApiOkResponse({ type: ProductDetailBody })
  @ApiBadRequestResponse({ description: 'validation.failed (details.fields)' })
  @ApiNotFoundResponse({ description: 'search.product-not-found' })
  @ApiTooManyRequestsResponse({ description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ description: 'search.unavailable' })
  async viewProductDetail(
    @Call() context: CallContext,
    @Param('productId') productId: string,
    @Query() query: Record<string, unknown>,
  ): Promise<ProductDetailBody> {
    const language = languageOf(query);
    const detail = this.answer(
      context,
      await this.detail.execute(context, {
        productId,
        ...(language === undefined ? {} : { language }),
      }),
    );
    return {
      productId: detail.productId,
      name: detail.name,
      shortDescription: detail.shortDescription,
      description: detail.description,
      categoryIds: [...detail.categoryIds],
      brand: detail.brand === null ? null : { slug: detail.brand.slug, name: detail.brand.name },
      specifications: detail.specifications.map((group) => ({
        groupCode: group.groupCode,
        specifications: group.specifications.map(({ code, name, value }) => ({
          code,
          name,
          value: specificationValue(value),
        })),
      })),
      images: detail.images.map(({ imageId, width, height, alt }) => ({
        imageId,
        width,
        height,
        alt,
      })),
      variantImages: detail.variantImages.map(({ variantId, imageIds }) => ({
        variantId,
        imageIds: [...imageIds],
      })),
      variantTypes: detail.variantTypes.map((type) => ({
        code: type.code,
        name: type.name,
        displayStyle: type.displayStyle,
        options: type.options.map(({ code, label, swatch }) => ({ code, label, swatch })),
      })),
      offers: detail.offers.map((offer) => ({
        offerId: offer.offerId,
        sellerId: offer.sellerId,
        seller: {
          storeName: offer.seller.storeName,
          ...(offer.seller.storeSlug === undefined ? {} : { storeSlug: offer.seller.storeSlug }),
          ...(offer.seller.logo === undefined
            ? {}
            : {
                logo: {
                  id: offer.seller.logo.id,
                  width: offer.seller.logo.width,
                  height: offer.seller.logo.height,
                },
              }),
          ...(offer.seller.minimumOrder === undefined
            ? {}
            : {
                minimumOrder:
                  offer.seller.minimumOrder === null ? null : money(offer.seller.minimumOrder),
              }),
        },
        units: offer.units.map((unit) => ({
          variantId: unit.variantId,
          label: unit.label,
          axes: unit.axes.map(({ typeCode, optionCode }) => ({ typeCode, optionCode })),
          price: money(unit.price),
          taxInclusive: unit.taxInclusive,
          special: unit.special === null ? null : { endsAt: unit.special.endsAt.toString() },
          sale:
            unit.sale === null
              ? null
              : {
                  price: money(unit.sale.price),
                  endsAt: unit.sale.endsAt?.toString() ?? null,
                  packDate: unit.sale.packDate,
                },
          regularPrice: unit.regularPrice === null ? null : money(unit.regularPrice),
          stock: { status: unit.stock.status, onlyLeft: unit.stock.onlyLeft },
        })),
        badges: offer.badges.map((badge) => ({
          typeCode: badge.typeCode,
          typeName: badge.typeName,
          artworkKey: badge.artworkKey,
          basis: badge.basis,
          sellerClaim: badge.sellerClaim,
          issuerName: badge.issuerName,
          validUntilLocalDate: badge.validUntilLocalDate,
          verifiedWithIssuer: badge.verifiedWithIssuer,
        })),
      })),
    };
  }

  private answer(
    context: CallContext,
    result: Result<ProductDetail, ProductDetailFailure | AccessDenied>,
  ): ProductDetail {
    if (result.ok) return result.value;
    const { error } = result;
    if (error.code === 'validation.failed') throw fail(400, error.code, { fields: error.fields });
    if (error.code === 'search.product-not-found') throw fail(404, error.code);
    const denied = ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS];
    if (denied !== undefined) throw fail(denied, error.code);
    this.#logger.warn({
      msg: 'search.product-detail-refused',
      code: error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    throw fail(503, 'search.unavailable');
  }
}

/** A specification value field by field, with a mutable list. */
function specificationValue(value: SpecificationValue): ProductDetailSpecificationValueBody {
  switch (value.kind) {
    case 'text':
      return { kind: 'text', text: value.text };
    case 'list':
      return { kind: 'list', items: [...value.items] };
    case 'measure':
      return { kind: 'measure', value: value.value, unitLabel: value.unitLabel };
    default:
      return { kind: value.kind, value: value.value };
  }
}

type SpecificationValue =
  ProductDetail['specifications'][number]['specifications'][number]['value'];
