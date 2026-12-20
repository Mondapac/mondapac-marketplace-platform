import { Body, Controller, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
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
import { ReportDietMistake } from '../application/use-cases/report-diet-mistake.use-case';
import { DIET_REPORT_REASONS } from '../domain/diet-report';
import { DietReportedDto, DietReportRequest } from './diet-review.dto';
import { closedBody, refusalWith } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

/**
 * The HTTP status of each refusal of the buyer's report: the display switch off and an unknown
 * product are 404 (the buyer saw no facts to report); the daily cap 429; a lost race 409.
 */
export const DIET_REPORT_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'catalog.food-data-off': 404,
  'catalog.product-not-found': 404,
  'catalog.diet-report-limit': 429,
  'conflict.retry': 409,
});

/**
 * A signed-in buyer's "Report a mistake" on a product's diet and allergen facts (DA2 part 4). The
 * buyer comes from the customer session, never from the body; CSRF token and the storefront's
 * origin; JSON only, a closed body. A thin adapter over `catalog.report-diet-mistake`; it logs its
 * outcome code, the Market and the correlation id only (never the buyer or the reason).
 */
@ApiTags('catalog')
@RoutePopulation('customer')
@ReadsSession()
@Controller('catalog/food-facts/reports')
export class DietReportController {
  readonly #logger = new Logger('DietReportController');

  constructor(private readonly report: ReportDietMistake) {}

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: "Report a mistake in a product's diet and allergen facts",
    description:
      `A signed-in buyer, with one reason code (${DIET_REPORT_REASONS.join(', ')}); no free text. ` +
      'Once per buyer and set of facts (repeating it answers the same). The facts go to the ' +
      'admin Diet review queue and the product\'s "free from", complete statement and diet ' +
      'labels hide until an admin decides. At most 20 reports a day per buyer. Answers ' +
      'catalog.food-data-off (404) while the Market shows no diet data to buyers.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: DietReportRequest })
  @ApiOkResponse({ type: DietReportedDto })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'access.unauthenticated or session.invalid',
  })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({
    type: ApiErrorBody,
    description: 'catalog.food-data-off or catalog.product-not-found',
  })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'conflict.retry (ask again)' })
  @ApiTooManyRequestsResponse({ type: ApiErrorBody, description: 'catalog.diet-report-limit' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'request.body-unsupported' })
  async create(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<DietReportedDto> {
    response.setHeader('Cache-Control', 'no-store');
    const closed = closedBody(request, body, ['productId', 'reason']);
    if (closed instanceof Error) {
      this.#log(context, 'request.invalid');
      throw closed;
    }
    const result = await this.report.execute(context, closed);
    this.#log(context, result.ok ? 'reported' : result.error.code);
    if (!result.ok) throw refusalWith(DIET_REPORT_STATUS, result.error, response, context);
    return result.value;
  }

  #log(context: CallContext, outcome: string): void {
    this.#logger.log({
      msg: 'catalog.report-diet-mistake-route',
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
