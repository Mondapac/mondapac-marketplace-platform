import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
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
import { deviceOf } from '../../identity';
import { ListOwnPushDevices } from '../application/use-cases/list-own-push-devices.use-case';
import { TurnOffPushDevice } from '../application/use-cases/turn-off-push-device.use-case';
import { TurnOnPushDevice } from '../application/use-cases/turn-on-push-device.use-case';
import { closedBody, refusal } from './http-answers';
import { OwnPushDevicesBody, PushDeviceBody, TurnOnPushDeviceBody } from './push-devices.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };

/**
 * The signed-in seller-side member's phone notifications (Web Push, panel sound phase 2): the
 * platform's public key with the member's devices, turning this browser on, and turning one off.
 * The seller, the account and the session come from the session, so no route names them. Every
 * answer is `Cache-Control: no-store`. Logs codes only, never a push address or a key. The contract
 * for the panel is in docs/modules/notifications/web-push.md.
 */
@ApiTags('notifications')
@RoutePopulation('seller')
@ReadsSession()
@Controller('notifications/seller/push')
export class SellerPushController {
  readonly #logger = new Logger('SellerPushController');

  constructor(
    private readonly list: ListOwnPushDevices,
    private readonly turnOn: TurnOnPushDevice,
    private readonly turnOff: TurnOffPushDevice,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The public key to subscribe with, and the member’s own devices',
    description: 'Needs ordering.seller-order.view. A member never sees a colleague’s device.',
  })
  @ApiOkResponse({ type: OwnPushDevicesBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async own(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.list.execute(context, {});
    this.log(
      'notifications.seller-push-list-route',
      context,
      result.ok ? 'listed' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }

  @Post('devices')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Turn phone notifications on for this browser, or confirm them',
    description:
      'Needs ordering.seller-order.view. The same browser again renews its device and ties it to this session, so the panel sends it each time it opens with notifications on.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: TurnOnPushDeviceBody })
  @ApiOkResponse({ type: PushDeviceBody })
  @ApiBadRequestResponse({
    ...ERROR,
    description:
      'validation.failed (details.fields: endpoint push-service-unknown; keys.p256dh or keys.auth invalid; an unknown field)',
  })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'notifications.push-device-limit: the member has 10 devices; turn one off first',
  })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'request.body-unsupported' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'notifications.push-unavailable (off on this platform) or access.unavailable',
  })
  async on(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const closed = closedBody(request, body, ['endpoint', 'keys']);
    if (closed !== null) throw closed;
    const { endpoint, keys } = body as Partial<TurnOnPushDeviceBody>;
    const result = await this.turnOn.execute(context, {
      endpoint,
      keys,
      device: deviceOf(request.get('user-agent')),
    });
    this.log('notifications.seller-push-on-route', context, result.ok ? 'on' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }

  @Delete('devices/:deviceId')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Turn phone notifications off for one of the member’s own devices',
    description: 'This browser or another one, for example a lost phone. Needs no permission.',
  })
  @ApiParam({ name: 'deviceId', format: 'uuid' })
  @ApiHeader(CSRF)
  @ApiNoContentResponse()
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({
    ...ERROR,
    description:
      'notifications.push-device-not-found (already off, unknown or not the member’s own)',
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async off(
    @Call() context: CallContext,
    @Param('deviceId') deviceId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.turnOff.execute(context, { deviceId });
    this.log('notifications.seller-push-off-route', context, result.ok ? 'off' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
  }

  private log(msg: string, context: CallContext, outcome: string): void {
    this.#logger.log({
      msg,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
