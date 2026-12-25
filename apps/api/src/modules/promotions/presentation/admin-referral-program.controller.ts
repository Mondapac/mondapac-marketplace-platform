import { Body, Controller, Get, HttpCode, Logger, Post, Query, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ListReferralVersions } from '../application/use-cases/list-referral-versions.use-case';
import { PreviewReferralProgram } from '../application/use-cases/preview-referral-program.use-case';
import { PublishReferralProgram } from '../application/use-cases/publish-referral-program.use-case';
import { TurnOffReferralProgram } from '../application/use-cases/turn-off-referral-program.use-case';
import { ViewReferralOptions } from '../application/use-cases/view-referral-options.use-case';
import { ViewReferralProgram } from '../application/use-cases/view-referral-program.use-case';
import { REFERRAL_DRAFT_FIELDS } from '../domain/referral-terms';
import { CouponOptionsBody, couponOptionsBody } from './admin-apology-coupons.dto';
import {
  PublishReferralTermsRequest,
  ReferralPreviewBody,
  ReferralProgramBody,
  ReferralTermsBody,
  ReferralTermsRequest,
  ReferralVersionsBody,
  referralPreviewBody,
  referralProgramBody,
  referralTermsBody,
  referralVersionsBody,
} from './admin-referral-program.dto';
import { closedBody, closedQuery, refusal } from './http-answers';

const ERROR = { type: Object };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const DENIED = { ...ERROR, description: 'access.denied' };
const WRITE_DENIED = { ...ERROR, description: 'access.denied or request.csrf' };
const DISABLED = { ...ERROR, description: 'promotions.disabled' };
const UNAVAILABLE = {
  ...ERROR,
  description: 'promotions.unavailable, also a Market without referral limits',
};
const CSRF = { name: CSRF_HEADER, required: true, description: 'Required on every unsafe route.' };

/**
 * The buyer referral reward (marketing plan PR 3.3): what is published, its cost check and its
 * versions. Every answer is `Cache-Control: no-store`; a log line holds codes only.
 */
@ApiTags('promotions')
@RoutePopulation('admin')
@ReadsSession()
@Controller('promotions/admin/referral-program')
export class AdminReferralProgramController {
  readonly #logger = new Logger('AdminReferralProgramController');

  constructor(
    private readonly view: ViewReferralProgram,
    private readonly versions: ListReferralVersions,
    private readonly couponOptions: ViewReferralOptions,
    private readonly preview: PreviewReferralProgram,
    private readonly publish: PublishReferralProgram,
    private readonly turnOff: TurnOffReferralProgram,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The buyer referral reward as published last (admin)',
    description: "Needs promotions.referral.view. With the Market's limits and this month's cost.",
  })
  @ApiOkResponse({ type: ReferralProgramBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(DISABLED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async current(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, {});
    return referralProgramBody(this.settle('promotions.referral-program-route', context, result));
  }

  @Get('versions')
  @ApiOperation({
    summary: 'The published versions of the buyer referral reward, the newest first (admin)',
    description: 'Needs promotions.referral.view. 20 at a time; `before` is the `next` of a page.',
  })
  @ApiQuery({ name: 'before', required: false })
  @ApiOkResponse({ type: ReferralVersionsBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(DISABLED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async history(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const malformed = closedQuery(query, ['before']);
    if (malformed !== null) throw malformed;
    const result = await this.versions.execute(context, query);
    return referralVersionsBody(this.settle('promotions.referral-versions-route', context, result));
  }

  @Get('options')
  @ApiOperation({
    summary: 'The promotions a referral coupon can come from (admin)',
    description:
      'Needs promotions.referral-program.publish. Running promotions with generated codes, paid by ' +
      'the platform, with a fixed amount.',
  })
  @ApiOkResponse({ type: CouponOptionsBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(DISABLED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async options(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.couponOptions.execute(context, {});
    return couponOptionsBody(this.settle('promotions.referral-options-route', context, result));
  }

  @Post('preview')
  @HttpCode(200)
  @ApiOperation({
    summary: 'The cost check of terms that are not published yet (admin)',
    description:
      'Needs promotions.referral-program.publish. Saves nothing. Answers what stops the terms ' +
      '(`fields`) instead of refusing them.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ReferralTermsRequest })
  @ApiOkResponse({ type: ReferralPreviewBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(WRITE_DENIED)
  @ApiNotFoundResponse(DISABLED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async check(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const malformed = closedBody(request, requestBody, REFERRAL_DRAFT_FIELDS);
    if (malformed !== null) throw malformed;
    const result = await this.preview.execute(context, requestBody);
    return referralPreviewBody(this.settle('promotions.referral-preview-route', context, result));
  }

  @Post('publish')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Publish the buyer referral reward as its next version (admin)',
    description:
      'Needs promotions.referral-program.publish and a fresh two-step code (second-factor.required ' +
      'with details.actionKey otherwise); refused in an acting-as session. Counts for friends who ' +
      'join from now on; the same terms again change nothing. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: PublishReferralTermsRequest })
  @ApiOkResponse({ type: ReferralTermsBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({
    ...ERROR,
    description: 'access.denied, request.csrf, second-factor.required or enrolment-required',
  })
  @ApiNotFoundResponse(DISABLED)
  @ApiConflictResponse({
    ...ERROR,
    description:
      'promotions.referral-program-changed (read it again), promotions.tax-ruling-pending or ' +
      'promotions.invalid-state',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async publishTerms(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const malformed = closedBody(request, requestBody, [
      ...REFERRAL_DRAFT_FIELDS,
      'expectedVersion',
    ]);
    if (malformed !== null) throw malformed;
    const result = await this.publish.execute(context, requestBody);
    return referralTermsBody(this.settle('promotions.referral-publish-route', context, result));
  }

  @Post('turn-off')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Stop new invites now (admin)',
    description:
      'Needs promotions.referral-program.publish; asks for no two-step code. The terms stay, as a ' +
      'new version that is off; friends who joined before are still rewarded. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse({ type: ReferralTermsBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(WRITE_DENIED)
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'promotions.invalid-state' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async stop(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const malformed = closedBody(request, requestBody);
    if (malformed !== null) throw malformed;
    const result = await this.turnOff.execute(context, {});
    return referralTermsBody(this.settle('promotions.referral-turn-off-route', context, result));
  }

  /** Logs codes only, then returns the value or throws the HTTP form of the refusal. */
  private settle<T>(
    msg: string,
    context: CallContext,
    result: Result<T, { readonly code: string } & Record<string, unknown>>,
  ): T {
    this.#logger.log({
      msg,
      outcome: result.ok ? 'done' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
