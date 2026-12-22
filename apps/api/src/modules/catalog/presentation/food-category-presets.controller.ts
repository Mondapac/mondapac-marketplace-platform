import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  Logger,
  Param,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProperty,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { CategoryAllergenPresetRead } from '../application/use-cases/category-allergen-preset-read.use-case';
import { CategoryAllergenPresetSet } from '../application/use-cases/category-allergen-preset-set.use-case';
import {
  OwnCategoryAllergenPresets,
  OWN_PRESETS_MAX_CATEGORIES,
} from '../application/use-cases/own-category-allergen-presets.use-case';
import { CATEGORY_ADMIN_STATUS } from './category-admin.controller';
import { CategoryAllergenPresetBody, CategoryAllergenPresetSetRequest } from './category-admin.dto';
import { answered, closedBody, refusalWith, type Refusal } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';

function log(
  logger: Logger,
  msg: string,
  context: CallContext,
  outcome: unknown | HttpException,
): void {
  logger.log({
    msg,
    outcome:
      outcome instanceof HttpException ? (outcome.getResponse() as { code: string }).code : 'ok',
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/**
 * The allergen preset of a category, in the admin panel (diet and allergen DA3 part 5b). A preset
 * is only a starting point offered to sellers; nothing here changes a product.
 */
@ApiTags('catalog')
@RoutePopulation('admin')
@ReadsSession()
@Controller('catalog/admin/categories/:categoryId/allergen-preset')
export class AdminCategoryAllergenPresetController {
  readonly #logger = new Logger('AdminCategoryAllergenPresetController');

  constructor(
    private readonly read: CategoryAllergenPresetRead,
    private readonly setPreset: CategoryAllergenPresetSet,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Read the allergen preset of a category',
    description:
      'Needs catalog.category-tree.view. What the category holds itself and the preset a product ' +
      "in it starts from (its own, else the nearest ancestor's); `offered` lists the Market's " +
      'allergen codes a preset may name.',
  })
  @ApiParam({ name: 'categoryId', description: 'The category. A UUID v7.' })
  @ApiOkResponse({ type: CategoryAllergenPresetBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async view(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
  ): Promise<CategoryAllergenPresetBody> {
    const result = await this.read.execute(context, { categoryId });
    const outcome = result.ok
      ? answered<CategoryAllergenPresetBody>(response, result.value)
      : refusalWith(CATEGORY_ADMIN_STATUS, result.error as Refusal, response, context);
    log(this.#logger, 'catalog.category-allergen-preset-read', context, outcome);
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }

  @Put()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Set the allergen preset of a category',
    description:
      "Needs catalog.category-tree.edit; refused in an acting-as session. Makes the category's " +
      'preset exactly the two lists (Contains, May contain); two empty lists clear it. Codes must ' +
      "be in the Market's active allergen list and in one list only. A preset never says None and " +
      'is never applied by itself. Not structural: the category version does not change.',
  })
  @ApiParam({ name: 'categoryId', description: 'The category. A UUID v7.' })
  @ApiHeader(CSRF)
  @ApiBody({ type: CategoryAllergenPresetSetRequest })
  @ApiOkResponse({ type: CategoryAllergenPresetBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'category.not-editable' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async put(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Body() body: unknown,
  ): Promise<CategoryAllergenPresetBody> {
    const input = closedBody(request, body, ['contains', 'mayContain']);
    let outcome: CategoryAllergenPresetBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.setPreset.execute(context, { ...input, categoryId });
      outcome = result.ok
        ? answered<CategoryAllergenPresetBody>(response, result.value)
        : refusalWith(CATEGORY_ADMIN_STATUS, result.error as Refusal, response, context);
    }
    log(this.#logger, 'catalog.category-allergen-preset-set', context, outcome);
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }
}

const OWN_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'access.denied': 403,
  'access.unavailable': 503,
});

export class OwnCategoryAllergenPresetBody {
  @ApiProperty({ format: 'uuid', description: 'The category the seller asked about.' })
  categoryId!: string;
  @ApiProperty({ format: 'uuid', description: 'The category that carries the preset.' })
  sourceCategoryId!: string;
  @ApiProperty({ type: [String] }) contains!: string[];
  @ApiProperty({ type: [String] }) mayContain!: string[];
}

export class OwnCategoryAllergenPresetsBody {
  @ApiProperty({ type: [OwnCategoryAllergenPresetBody] })
  presets!: OwnCategoryAllergenPresetBody[];
}

/**
 * The preset the seller's Food facts card may offer (diet and allergen DA3 part 5b): read only, by
 * the categories of the product being edited.
 */
@ApiTags('catalog')
@RoutePopulation('seller')
@ReadsSession()
@Controller('catalog/seller/food-facts/category-presets')
export class FoodCategoryPresetsController {
  readonly #logger = new Logger('FoodCategoryPresetsController');

  constructor(private readonly presets: OwnCategoryAllergenPresets) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'The allergen presets of a product’s categories (seller)',
    description:
      'Needs catalog.own-product.edit. For each asked category its own preset, else the nearest ' +
      "ancestor's, with the codes the Market still offers; a category with none is left out. A " +
      'starting point the seller may apply and must check against the pack label.',
  })
  @ApiQuery({
    name: 'categoryIds',
    description: `Comma-separated category ids, at most ${OWN_PRESETS_MAX_CATEGORIES}.`,
  })
  @ApiOkResponse({ type: OwnCategoryAllergenPresetsBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async get(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query('categoryIds') categoryIds: unknown,
  ): Promise<OwnCategoryAllergenPresetsBody> {
    const ids = typeof categoryIds === 'string' ? categoryIds.split(',') : categoryIds;
    const result = await this.presets.execute(context, { categoryIds: ids });
    const outcome = result.ok
      ? answered<OwnCategoryAllergenPresetsBody>(response, result.value)
      : refusalWith(OWN_STATUS, result.error as Refusal, response, context);
    log(this.#logger, 'catalog.own-category-allergen-presets', context, outcome);
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }
}
