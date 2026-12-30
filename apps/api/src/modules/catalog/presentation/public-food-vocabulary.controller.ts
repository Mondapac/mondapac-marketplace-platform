import { Controller, Get, Header, Logger, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { PublicFoodVocabularyQuery } from '../application/use-cases/public-food-vocabulary.use-case';
import { fail } from './http-answers';

/** A locale tag as the buyer site sends it (`en`, `fa`, `en-AU`); anything else is refused. */
const LOCALE = /^[a-z]{2,3}(-[A-Z][a-z]{3})?(-[A-Z]{2}|-[0-9]{3})?$/u;

export class FoodVocabularyEntryBody {
  @ApiProperty({ description: 'The fixed code (shared-kernel food-facts.ts).' }) code!: string;
  @ApiProperty({
    description:
      'The name in `locale` with the name in `defaultLocale` behind it ("شیر / Milk"); without a ' +
      'translation the name in `defaultLocale`, else English.',
  })
  name!: string;
}

export class FoodVocabularyGroupBody {
  @ApiProperty({ example: 'tree-nuts' }) code!: string;
  @ApiProperty({
    type: [String],
    description: "The members the Market lists, in the Market's order.",
  })
  members!: string[];
}

export class FoodVocabularyBody {
  @ApiProperty({ description: 'The locale names are in (the asked one if supported).' })
  locale!: string;
  @ApiProperty({ description: "The Market's default locale." }) defaultLocale!: string;
  @ApiProperty({
    type: [FoodVocabularyEntryBody],
    description: "The Market's legal allergen list, in the Market's order.",
  })
  allergens!: FoodVocabularyEntryBody[];
  @ApiProperty({ type: [FoodVocabularyGroupBody] }) groups!: FoodVocabularyGroupBody[];
  @ApiProperty({
    type: [FoodVocabularyEntryBody],
    description: 'The diets a seller declares, in the order offered.',
  })
  diets!: FoodVocabularyEntryBody[];
  @ApiProperty({
    type: [String],
    description: 'Diets worked out from the nutrition panel; the buyer site names them.',
  })
  computedDiets!: string[];
}

/**
 * The words of the buyer's food preferences (diet and allergen plan, DA5): no session is read; the
 * Market is the request's. In the default per-origin rate-limit class, `no-store` like the other
 * public catalogue reads.
 */
@ApiTags('catalog')
@RoutePopulation('customer')
@Controller('catalog/food-vocabulary')
export class PublicFoodVocabularyController {
  readonly #logger = new Logger('PublicFoodVocabularyController');

  constructor(private readonly vocabulary: PublicFoodVocabularyQuery) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'The allergens and diets a buyer may pick (public)',
    description:
      "No session needed. The Market's legal allergen list and declared diets, in the order " +
      'the Food facts attributes offer them, the allergen groups (tree nuts) and the computed ' +
      'diets. Optional `locale`; a translated name carries the default-locale name behind it, and ' +
      'names fall back to the default locale. A Market without food data answers empty lists.',
  })
  @ApiQuery({ name: 'locale', required: false, type: String })
  @ApiOkResponse({ type: FoodVocabularyBody })
  @ApiBadRequestResponse({ description: 'validation.failed (details.fields)' })
  @ApiTooManyRequestsResponse({ description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ description: 'catalog.food-vocabulary-unavailable' })
  async read(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
  ): Promise<FoodVocabularyBody> {
    const unknown = Object.keys(query)
      .filter((key) => key !== 'locale')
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
    const locale = query['locale'];
    if (locale !== undefined && (typeof locale !== 'string' || !LOCALE.test(locale))) {
      throw fail(400, 'validation.failed', { fields: [{ path: 'locale', code: 'invalid' }] });
    }
    const result = await this.vocabulary.execute(context, locale === undefined ? {} : { locale });
    if (result.ok) return JSON.parse(JSON.stringify(result.value)) as FoodVocabularyBody;
    const denied = ACCESS_DENIED_STATUS[result.error.code as keyof typeof ACCESS_DENIED_STATUS];
    if (denied !== undefined) throw fail(denied, result.error.code);
    this.#logger.warn({
      msg: 'catalog.food-vocabulary-refused',
      code: result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    throw fail(503, 'catalog.food-vocabulary-unavailable');
  }
}
