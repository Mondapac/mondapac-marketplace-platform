import { Body, Controller, Delete, Get, HttpCode, Logger, Put, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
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
import { RemoveFoodPreferences } from '../application/use-cases/remove-food-preferences.use-case';
import { SaveFoodPreferences } from '../application/use-cases/save-food-preferences.use-case';
import { ViewFoodPreferences } from '../application/use-cases/view-food-preferences.use-case';
import {
  FOOD_PREFERENCES_FIELDS,
  FoodPreferencesBody,
  FoodPreferencesRequest,
  foodPreferencesBody,
} from './food-preferences.dto';
import { closedBody, refusal } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };

/** Logs the route's outcome: a code, never a code of the profile or an id of the customer's. */
function logRoute(logger: Logger, msg: string, context: CallContext, outcome: string): void {
  logger.log({
    msg,
    outcome,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/**
 * The signed-in customer's food preferences (diet and allergen plan, DA5): kept only with explicit
 * consent, removed in one call. Thin adapters: the customer comes from the session, never from the
 * body; each use case reaches only the caller's own profile. Every answer is
 * `Cache-Control: no-store`.
 */
@ApiTags('customers')
@RoutePopulation('customer')
@ReadsSession()
@Controller('customers/me/food-preferences')
export class FoodPreferencesController {
  readonly #logger = new Logger('FoodPreferencesController');

  constructor(
    private readonly view: ViewFoodPreferences,
    private readonly save: SaveFoodPreferences,
    private readonly remove: RemoveFoodPreferences,
  ) {}

  @Get()
  @ApiOperation({
    summary: "The customer's food preferences",
    description:
      'saved false when nothing is kept; consentVersion names the text a save must agree to.',
  })
  @ApiOkResponse({ type: FoodPreferencesBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'customers.unavailable' })
  async index(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, {});
    logRoute(
      this.#logger,
      'customers.view-food-preferences-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return foodPreferencesBody(result.value);
  }

  @Put()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Save the food preferences with consent',
    description:
      'Replaces the whole profile. Needs consent true and the current consentVersion; each save ' +
      'records the consent again. At least one allergen or diet (remove the profile instead).',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: FoodPreferencesRequest })
  @ApiOkResponse({ type: FoodPreferencesBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiUnprocessableEntityResponse({
    ...ERROR,
    description: 'customers.food-consent-required (details.consentVersion)',
  })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'customers.unavailable' })
  async put(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, FOOD_PREFERENCES_FIELDS);
    if (invalid !== null) throw invalid;
    const result = await this.save.execute(context, requestBody as Record<string, unknown>);
    logRoute(
      this.#logger,
      'customers.save-food-preferences-route',
      context,
      result.ok ? 'saved' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return foodPreferencesBody(result.value);
  }

  @Delete()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Remove the food preferences',
    description: 'Withdraws the consent and deletes the profile at once. Safe to repeat.',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse({ type: FoodPreferencesBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'customers.unavailable' })
  async delete(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.remove.execute(context, {});
    logRoute(
      this.#logger,
      'customers.remove-food-preferences-route',
      context,
      result.ok ? 'removed' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return foodPreferencesBody(result.value);
  }
}
