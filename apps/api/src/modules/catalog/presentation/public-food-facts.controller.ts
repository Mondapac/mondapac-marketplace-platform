import { Controller, Get, Header, Logger, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiExtraModels,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { parseIdList } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import {
  MAX_PUBLIC_FOOD_FACTS_OFFERS,
  PublicFoodFactsQuery,
} from '../application/use-cases/public-food-facts.use-case';
import { fail } from './http-answers';

export class OfferFoodFactsBody {
  @ApiProperty({ description: 'False: the product holds no food facts ("not recorded").' })
  recorded!: boolean;
  @ApiPropertyOptional({
    description: 'True when the permissive facts show (reviewed, or no review needed).',
  })
  reviewed?: boolean;
  @ApiPropertyOptional({ type: [String], description: 'Allergen codes; shown even under review.' })
  contains?: string[];
  @ApiPropertyOptional({
    type: [String],
    description: "The product's own plus the seller's shop level when handled on site.",
  })
  mayContain?: string[];
  @ApiPropertyOptional({ description: 'False while not reviewed.' }) statementComplete?: boolean;
  @ApiPropertyOptional({ type: [String], description: 'Empty unless complete and reviewed.' })
  freeFrom?: string[];
  @ApiPropertyOptional({
    type: [String],
    description: 'Declared and computed diet codes; empty while not reviewed.',
  })
  diets?: string[];
}

export class OfferFoodFactsEntryBody {
  @ApiProperty() offerId!: string;
  @ApiProperty() productId!: string;
  @ApiProperty({ type: OfferFoodFactsBody }) facts!: OfferFoodFactsBody;
}

export class FoodPanelBody {
  @ApiProperty({ enum: ['per-100g', 'per-100ml'], nullable: true, type: String })
  basis!: string | null;
  @ApiProperty({ nullable: true, type: Number, description: 'g or mL, as the basis.' })
  servingSize!: number | null;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    description:
      'Per 100 g or 100 mL: energy (kJ), protein, fatTotal, fatSaturated, carbohydrate, sugars ' +
      '(g), sodium (mg). A row the label does not give is absent.',
  })
  nutrition!: Record<string, number>;
  @ApiProperty({ nullable: true, type: String, description: 'As printed on the pack.' })
  ingredients!: string | null;
}

export class ProductFoodPanelBody {
  @ApiProperty() productId!: string;
  @ApiProperty({ type: FoodPanelBody }) panel!: FoodPanelBody;
}

export class PublicFoodFactsBody {
  @ApiProperty({
    description: "The Market's buyer display switch. False: nothing else is answered.",
  })
  shown!: boolean;
  @ApiPropertyOptional({ type: [OfferFoodFactsEntryBody] }) offers?: OfferFoodFactsEntryBody[];
  @ApiPropertyOptional({ type: [ProductFoodPanelBody] }) products?: ProductFoodPanelBody[];
}

/**
 * The buyer's diet and allergen facts of some Offers (diet and allergen plan section 9, DA4): the
 * product page's Food and nutrition section and the cart's allergy warning. No session is read; the
 * Market is the request's. `no-store`: a review decision or the admin's switch shows at once.
 */
@ApiTags('catalog')
@ApiExtraModels(OfferFoodFactsBody, FoodPanelBody)
@RoutePopulation('customer')
@Controller('catalog/food-facts')
export class PublicFoodFactsController {
  readonly #logger = new Logger('PublicFoodFactsController');

  constructor(private readonly foodFacts: PublicFoodFactsQuery) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'The diet and allergen facts a buyer sees of some Offers (public)',
    description:
      'No session needed. While the Market\'s "Show diet and allergen data to buyers" switch is ' +
      'off (or cannot be read) answers `{ shown: false }`. On: per published Offer its facts ' +
      '("contains" and "may contain" always; "free from", the complete statement and diet ' +
      'labels only after review) and per product its nutrition panel and ingredients.',
  })
  @ApiQuery({
    name: 'offerIds',
    description: `Offer ids, comma separated: 1 to ${MAX_PUBLIC_FOOD_FACTS_OFFERS}, each once.`,
  })
  @ApiOkResponse({ type: PublicFoodFactsBody })
  @ApiBadRequestResponse({ description: 'validation.failed (details.fields)' })
  @ApiTooManyRequestsResponse({ description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ description: 'catalog.unavailable' })
  async read(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
  ): Promise<PublicFoodFactsBody> {
    const unknown = Object.keys(query)
      .filter((key) => key !== 'offerIds')
      .sort()
      .slice(0, 10);
    if (unknown.length > 0) {
      throw fail(400, 'validation.failed', {
        fields: unknown.map((key) => ({
          path: Array.from(key).slice(0, 64).join('').replace(/\p{C}/gu, '�'),
          code: 'unknown-field',
        })),
      });
    }
    // 1 to 50 well-formed ids, each once; anything else (a repeated key too) is refused whole.
    const offerIds = parseIdList<'Offer'>(query['offerIds'], MAX_PUBLIC_FOOD_FACTS_OFFERS);
    if (offerIds === null) {
      throw fail(400, 'validation.failed', { fields: [{ path: 'offerIds', code: 'format' }] });
    }
    const result = await this.foodFacts.execute(context, { offerIds });
    if (result.ok) return JSON.parse(JSON.stringify(result.value)) as PublicFoodFactsBody;
    const { code } = result.error;
    const denied = ACCESS_DENIED_STATUS[code as keyof typeof ACCESS_DENIED_STATUS];
    if (denied !== undefined) throw fail(denied, code);
    if (code === 'validation.failed' || code === 'batch.too-large') {
      throw fail(400, 'validation.failed', { fields: [{ path: 'offerIds', code: 'format' }] });
    }
    this.#logger.warn({
      msg: 'catalog.public-food-facts-refused',
      code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    throw fail(503, 'catalog.unavailable');
  }
}
