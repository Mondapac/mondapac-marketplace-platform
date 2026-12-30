import { Body, Controller, HttpCode, Logger, Param, Post, Req, Res } from '@nestjs/common';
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
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { SendApplicationReminder } from '../application/use-cases/send-application-reminder.use-case';
import { StopApplicationReminders } from '../application/use-cases/stop-application-reminders.use-case';
import { ApplicationReminderSentBody } from './draft-progress.dto';
import { errorOf, fail } from './my-file.answer';
import { parseEmptyBody, type FieldProblem } from './my-file.body';
import { SellersErrorBody } from './my-file.dto';

/**
 * An admin reminds a seller of an unfinished application (seller sign-up journey PR 4.1). Unsafe, so it
 * needs `Origin`, `Sec-Fetch-Site: same-origin` and the CSRF header; the use case's gate decides who may.
 */
@ApiTags('sellers')
@RoutePopulation('admin')
@ReadsSession()
@Controller('sellers/admin')
export class AdminApplicationReminderController {
  constructor(private readonly send: SendApplicationReminder) {}

  @Post(':sellerId/reminder')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Remind a seller of an unfinished application (admin)',
    description:
      'Emails the Seller Owner that the application is not finished or not submitted. At most 3 for one ' +
      'application, the automatic ones included, and one a day; none once the seller stopped them. ' +
      'Audited. The body is empty. Needs sellers.seller-file.review.',
  })
  @ApiParam({ name: 'sellerId', description: 'The seller id (UUID).' })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiOkResponse({ type: ApplicationReminderSentBody })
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
    description:
      'reminder.not-needed (submitted, decided, outside the open areas, or sign-up is closed), ' +
      'reminder.stopped, reminder.limit-reached, reminder.too-soon or conflict.stale',
  })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: SellersErrorBody, description: 'sellers.unavailable' })
  async remind(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<ApplicationReminderSentBody> {
    response.setHeader('Cache-Control', 'no-store');
    if (request.is('application/json') !== 'application/json') {
      throw fail(415, 'request.body-unsupported');
    }
    const shape: Record<string, never> | readonly FieldProblem[] = parseEmptyBody(body);
    if (Array.isArray(shape)) throw fail(400, 'validation.failed', { fields: shape });
    const result = await this.send.execute(context, { sellerId });
    if (!result.ok) throw errorOf(result.error, response);
    return {
      sentCount: result.value.sentCount,
      lastSentAt: result.value.lastSentAt.toString(),
    };
  }
}

export class StopRemindersRequest {
  @ApiProperty({ description: "The token of the mailed link's fragment" })
  token!: string;
}

export class RemindersStoppedBody {
  @ApiProperty({
    description: 'Always true: no reminder goes out for the application of this link',
  })
  stopped!: true;
}

/**
 * "Stop these reminders" of the mail. No session is read. Unsafe, so its Origin must be on the seller
 * panel's allow-list, and it counts in the strict per-origin class of anonymous routes. The token comes
 * in the body: never in a URL and never in a log.
 */
@ApiTags('sellers')
@RateLimit('anonymous-identity')
@RoutePopulation('seller')
@Controller('sellers/application-reminders')
export class StopApplicationRemindersController {
  readonly #logger = new Logger('StopApplicationRemindersController');

  constructor(private readonly stop: StopApplicationReminders) {}

  @Post('stop')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Stop the reminders of the application of the link (public)',
    description: 'A link that is cut off or was never made is link.rejected.',
  })
  @ApiBody({ type: StopRemindersRequest })
  @ApiOkResponse({ type: RemindersStoppedBody })
  @ApiBadRequestResponse({
    type: SellersErrorBody,
    description: 'validation.failed (details.fields) or link.rejected',
  })
  @ApiForbiddenResponse({
    type: SellersErrorBody,
    description: 'request.csrf (a refused origin)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ type: SellersErrorBody, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ type: SellersErrorBody, description: 'sellers.unavailable' })
  async stopped(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<RemindersStoppedBody> {
    response.setHeader('Cache-Control', 'no-store');
    if (request.is('application/json') !== 'application/json') {
      throw fail(415, 'request.body-unsupported');
    }
    const isObject = typeof body === 'object' && body !== null && !Array.isArray(body);
    if (!isObject || Object.keys(body).some((key) => key !== 'token')) {
      throw fail(400, 'validation.failed', { fields: [{ path: '', code: 'shape' }] });
    }
    const result = await this.stop.execute(context, { token: (body as { token?: unknown }).token });
    this.#logger.log({
      msg: 'sellers.stop-application-reminders-route',
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) {
      if (result.error.code === 'link.rejected') throw fail(400, 'link.rejected');
      throw errorOf(result.error, response);
    }
    return result.value;
  }
}
