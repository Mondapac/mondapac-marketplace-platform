import { Controller, Get, Logger, Res } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ViewPushDelivery } from '../application/use-cases/view-push-delivery.use-case';
import { refusal } from './http-answers';
import { PushDeliveryBody } from './push-devices.dto';

const ERROR = { type: Object };

/**
 * How the sellers' phone notifications go, for the admin's Order alerts page (Web Push, panel sound
 * phase 2). `Cache-Control: no-store`. Logs codes only.
 */
@ApiTags('notifications')
@RoutePopulation('admin')
@ReadsSession()
@Controller('notifications/admin/push-delivery')
export class AdminPushDeliveryController {
  readonly #logger = new Logger('AdminPushDeliveryController');

  constructor(private readonly view: ViewPushDelivery) {}

  @Get()
  @ApiOperation({
    summary: 'The phone notifications of the last 24 hours, by push service',
    description:
      'Needs settings.order-alerts.view. Counts of requests to each push service, and the open alert of one that refuses our key or does not answer.',
  })
  @ApiOkResponse({ type: PushDeliveryBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async delivery(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, {});
    this.#logger.log({
      msg: 'notifications.admin-push-delivery-route',
      outcome: result.ok ? 'viewed' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
