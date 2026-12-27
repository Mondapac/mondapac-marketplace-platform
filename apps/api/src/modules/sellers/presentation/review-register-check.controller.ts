import { Body, Controller, Get, HttpCode, Logger, Param, Post, Req, Res } from '@nestjs/common';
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
import { ReviewRegisterCheckRead } from '../application/use-cases/review-register-check-read.use-case';
import { ReviewRegisterRelookup } from '../application/use-cases/review-register-relookup.use-case';
import { ReviewRemoveRegisterName } from '../application/use-cases/review-remove-register-name.use-case';
import { errorOf, fail } from './my-file.answer';
import { parseEmptyBody, type FieldProblem } from './my-file.body';
import { SellersErrorBody } from './my-file.dto';
import {
  RegisterNameRemovedBody,
  RegisterRelookupBody,
  ReviewRegisterCheckBody,
} from './review-register-check.dto';

/**
 * The register state of a seller's file for a reviewer (sellers design 6.2, 7.7; slice 4a). A
 * thin adapter: the `CallContext` comes from `@Call()` and the admin session cookie of the
 * request's Market (`@RoutePopulation('admin')` with `@ReadsSession()`); the controller
 * authenticates only. The use case's gate decides who may read (`sellers.seller-file.review`), and the seller id of the path
 * is read with the request's Market, so a seller of another Market is `file.not-found`,
 * byte-identical to an unknown id (AC 1). The seller id is a UUID, not personal data; the answer
 * holds no business data and no register value, and is `no-store` all the same. Asking again is an
 * unsafe request, so it also needs `Origin`, `Sec-Fetch-Site: same-origin` and the CSRF header.
 */
@ApiTags('sellers')
@RoutePopulation('admin')
@ReadsSession()
@Controller('sellers/admin')
export class ReviewRegisterCheckController {
  readonly #logger = new Logger('ReviewRegisterCheckController');

  constructor(
    private readonly read: ReviewRegisterCheckRead,
    private readonly relookup: ReviewRegisterRelookup,
    private readonly removeRegisterName: ReviewRemoveRegisterName,
  ) {}

  @Get(':sellerId/register-check')
  @ApiOperation({
    summary: 'The register state of a seller file (reviewer)',
    description:
      "Where the file's current business number stands against the official register: the " +
      'state, the mismatch flags, when and by whom it was last asked, and whether it blocks ' +
      'the submission or the approval. Never a register value. Needs sellers.seller-file.review.',
  })
  @ApiParam({ name: 'sellerId', description: 'The seller id (UUID).' })
  @ApiOkResponse({ type: ReviewRegisterCheckBody })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({
    type: SellersErrorBody,
    description: 'file.not-found (also for an id of another Market or a malformed id)',
  })
  @ApiServiceUnavailableResponse({ type: SellersErrorBody, description: 'access.unavailable' })
  async registerCheck(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ReviewRegisterCheckBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.read.execute(context, { sellerId });
    this.#logger.log({
      msg: 'sellers.review-register-check-read',
      outcome: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw errorOf(result.error, response);
    return result.value;
  }

  @Post(':sellerId/register-check')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Ask the register again (reviewer)',
    description:
      'Asks the official register for the number the file holds now, whatever the last answer, ' +
      'and keeps the new one: the way to clear a wrong "not found". An earlier answer stays when ' +
      'the register cannot be reached. For a seller that is not approved, submitted or not. At ' +
      "most 30 a day per admin, inside the Market's daily budget. Audited. Never a register " +
      'value. The body is empty. Needs sellers.seller-file.review.',
  })
  @ApiParam({ name: 'sellerId', description: 'The seller id (UUID).' })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiOkResponse({ type: RegisterRelookupBody })
  @ApiBadRequestResponse({
    type: SellersErrorBody,
    description: 'validation.failed (a body with fields)',
  })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'request.csrf or access.denied' })
  @ApiNotFoundResponse({
    type: SellersErrorBody,
    description: 'file.not-found (also for an id of another Market or a malformed id)',
  })
  @ApiConflictResponse({
    type: SellersErrorBody,
    description:
      'review.no-register-lookup (the Market has no lookup: record a manual check), ' +
      'file.incomplete (no number saved), seller-access.wrong-state (the seller is approved), ' +
      'file.decision-in-progress, conflict.stale (the number, or its stored result, changed meanwhile)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({
    type: SellersErrorBody,
    description:
      "lookup.limit (this admin's day) or request.throttled (the Market's daily budget), with " +
      'details.retryAfterSeconds and Retry-After',
  })
  @ApiServiceUnavailableResponse({
    type: SellersErrorBody,
    description: 'sellers.unavailable or access.unavailable',
  })
  async askAgain(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<RegisterRelookupBody> {
    response.setHeader('Cache-Control', 'no-store');
    if (request.is('application/json') !== 'application/json') {
      this.logRelookup(context, 'request.body-unsupported');
      throw fail(415, 'request.body-unsupported');
    }
    const shape: Record<string, never> | readonly FieldProblem[] = parseEmptyBody(body);
    if (Array.isArray(shape)) {
      this.logRelookup(context, 'validation.failed');
      throw fail(400, 'validation.failed', { fields: shape });
    }
    const result = await this.relookup.execute(context, { sellerId });
    this.logRelookup(context, result.ok ? result.value.answer : result.error.code);
    if (!result.ok) throw errorOf(result.error, response);
    return result.value;
  }

  @Post(':sellerId/register-name/remove')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Delete the registered name (reviewer)',
    description:
      'For a notice of the official register that it withdraws the data: deletes the business name that ' +
      'came from the register from the draft and from every submission of this seller, approved or ' +
      'not. A waiting application that holds it is withdrawn, and the seller enters a name again. A ' +
      'name the seller typed is not touched. Audited, without the name. The body is empty. Needs ' +
      'sellers.seller-file.review and identity.seller-access.approve.',
  })
  @ApiParam({ name: 'sellerId', description: 'The seller id (UUID).' })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiOkResponse({ type: RegisterNameRemovedBody })
  @ApiBadRequestResponse({
    type: SellersErrorBody,
    description: 'validation.failed (a body with fields)',
  })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({
    type: SellersErrorBody,
    description: 'request.csrf or access.denied (also an acting-as session)',
  })
  @ApiNotFoundResponse({
    type: SellersErrorBody,
    description: 'file.not-found (also for an id of another Market or a malformed id)',
  })
  @ApiConflictResponse({
    type: SellersErrorBody,
    description: 'review.no-register-name, file.decision-in-progress or conflict.stale',
  })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: SellersErrorBody, description: 'sellers.unavailable' })
  async removeName(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<RegisterNameRemovedBody> {
    response.setHeader('Cache-Control', 'no-store');
    if (request.is('application/json') !== 'application/json') {
      throw fail(415, 'request.body-unsupported');
    }
    const shape: Record<string, never> | readonly FieldProblem[] = parseEmptyBody(body);
    if (Array.isArray(shape)) throw fail(400, 'validation.failed', { fields: shape });
    const result = await this.removeRegisterName.execute(context, { sellerId });
    if (!result.ok) throw errorOf(result.error, response);
    return result.value;
  }

  private logRelookup(context: CallContext, outcome: string): void {
    this.#logger.log({
      msg: 'sellers.review-register-relookup',
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
