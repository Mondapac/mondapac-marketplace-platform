import { Body, Controller, HttpCode, Logger, Param, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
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
import { ApprovePromotion } from '../application/use-cases/approve-promotion.use-case';
import { DeclinePromotion } from '../application/use-cases/decline-promotion.use-case';
import { closedBody, refusal } from './http-answers';
import { DecidedPromotionBody } from './promotions.dto';

const ERROR = { type: Object };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const CSRF = { name: CSRF_HEADER, required: true, description: 'Required on every unsafe route.' };

/**
 * The platform's promotions that can give one buyer more than a gift coupon may: a second admin
 * decides (`openApproval` of `GET promotions/admin/promotions/:id` names the entry). Every answer is
 * `Cache-Control: no-store`, and a log line holds codes only.
 */
@ApiTags('promotions')
@RoutePopulation('admin')
@ReadsSession()
@Controller('promotions/admin/promotion-approvals')
export class AdminPromotionApprovalsController {
  readonly #logger = new Logger('AdminPromotionApprovalsController');

  constructor(
    private readonly approve: ApprovePromotion,
    private readonly decline: DeclinePromotion,
  ) {}

  @Post(':id/approve')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Approve a platform promotion above the limit for one buyer (a second admin)',
    description:
      'Needs promotions.gift-coupon.approve, a Platform Administrator for 72 hours, and always a ' +
      'fresh two-step code for this one entry (second-factor.required with details.actionKey and ' +
      'details.subject otherwise); refused in an acting-as session and to everybody who made or ' +
      'changed the promotion since it was approved last. The promotion is live from its start. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid', description: 'The id of the entry (openApproval.id).' })
  @ApiOkResponse({ type: DecidedPromotionBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({
    ...ERROR,
    description: 'access.denied, request.csrf, second-factor.required or enrolment-required',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'promotions.approver-is-requester, promotions.approver-not-settled, ' +
      'promotions.requester-not-settled, or promotions.invalid-state (decided or changed since)',
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'promotions.unavailable' })
  async approvePromotion(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() requestBody: unknown,
  ): Promise<DecidedPromotionBody> {
    response.setHeader('Cache-Control', 'no-store');
    const malformed = closedBody(request, requestBody);
    if (malformed !== null) throw malformed;
    const result = await this.approve.execute(context, { approvalId: id });
    return this.settle('promotions.approve-promotion-route', context, result);
  }

  @Post(':id/decline')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Decline a platform promotion above the limit for one buyer (a second admin)',
    description:
      'Needs promotions.gift-coupon.approve; refused in an acting-as session and to everybody who ' +
      'made or changed the promotion since it was approved last. It is stopped for good. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid', description: 'The id of the entry (openApproval.id).' })
  @ApiOkResponse({ type: DecidedPromotionBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'promotions.approver-is-requester or promotions.invalid-state (decided or changed since)',
  })
  async declinePromotion(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() requestBody: unknown,
  ): Promise<DecidedPromotionBody> {
    response.setHeader('Cache-Control', 'no-store');
    const malformed = closedBody(request, requestBody);
    if (malformed !== null) throw malformed;
    const result = await this.decline.execute(context, { approvalId: id });
    return this.settle('promotions.decline-promotion-route', context, result);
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
