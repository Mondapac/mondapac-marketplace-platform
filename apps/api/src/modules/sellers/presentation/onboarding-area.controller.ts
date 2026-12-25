import { Controller, Get, HttpException, Query, Res } from '@nestjs/common';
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
import type { Response } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import {
  OnboardingArea,
  type OnboardingAreaAnswer,
} from '../application/use-cases/onboarding-area.use-case';
import { SellersErrorBody } from './my-file.dto';

export class OnboardingAreaBody {
  @ApiProperty({
    enum: ['open', 'not-yet', 'unknown'],
    description:
      '`open`: the Market takes new sellers at this postcode. `not-yet`: it does not, or no area ' +
      "lists the postcode. `unknown`: not a postcode of the Market's format.",
  })
  answer!: OnboardingAreaAnswer;
}

/** How long a cache may repeat a yes or a no: an admin's switch shows within a minute. */
const CACHE_SECONDS = 60;

/**
 * The postcode check of the public sell page (seller sign-up journey PR 1.3). A thin adapter over
 * one anonymous use case: no session is read and nothing is stored. The answer is the same for
 * everybody in a Market, so it may be cached for a minute, apart per Market; a refusal never is.
 * It reads the ServiceArea store, so it is counted per origin (ADR-0060 decision 6).
 */
@ApiTags('sellers')
@RoutePopulation('customer')
@RateLimit('default')
@Controller('sellers/onboarding-area')
export class OnboardingAreaController {
  constructor(private readonly area: OnboardingArea) {}

  @Get()
  @ApiOperation({
    summary: 'Whether the Market takes new sellers at a postcode (public)',
    description:
      'No session needed. Help before sign-up, not a lock: the address step decides. The answer ' +
      'never names or lists areas.',
  })
  @ApiQuery({ name: 'postcode', required: true, description: '1 to 16 characters' })
  @ApiOkResponse({ type: OnboardingAreaBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiTooManyRequestsResponse({ description: 'request.throttled' })
  @ApiServiceUnavailableResponse({
    type: SellersErrorBody,
    description: 'sellers.unavailable: the areas could not be read; this is not a "not yet"',
  })
  async check(
    @Call() context: CallContext,
    @Query('postcode') postcode: unknown,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OnboardingAreaBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.area.execute(context, { postcode });
    if (!result.ok) {
      const { error } = result;
      if (error.code === 'validation.failed') {
        throw new HttpException(
          { statusCode: 400, code: error.code, details: { fields: error.fields } },
          400,
        );
      }
      const status = ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS] ?? 503;
      throw new HttpException({ statusCode: status, code: error.code }, status);
    }
    response.setHeader('Cache-Control', `public, max-age=${CACHE_SECONDS}`);
    response.vary('x-market-id');
    return { answer: result.value };
  }
}
