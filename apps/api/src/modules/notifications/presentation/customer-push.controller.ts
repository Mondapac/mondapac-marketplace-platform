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
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { deviceOf } from '../../identity';
import { ConfirmCustomerPushDevice } from '../application/use-cases/confirm-customer-push-device.use-case';
import { ListOwnCustomerPushDevices } from '../application/use-cases/list-own-customer-push-devices.use-case';
import { StopOwnCustomerPush } from '../application/use-cases/stop-own-customer-push.use-case';
import { TurnOffCustomerPushDevice } from '../application/use-cases/turn-off-customer-push-device.use-case';
import { TurnOnCustomerPushDevice } from '../application/use-cases/turn-on-customer-push-device.use-case';
import {
  ConfirmCustomerPushDeviceBody,
  CustomerPushDeviceBody,
  OwnCustomerPushDevicesBody,
  TurnOnCustomerPushDeviceBody,
} from './customer-push.dto';
import { closedBody, refusal } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const FIELDS =
  'validation.failed (details.fields: endpoint push-service-unknown; keys.p256dh or keys.auth invalid; an unknown field)';

/**
 * The signed-in buyer's marketing notifications on a phone or computer (marketing plan PR 5.5): the
 * public key with the buyer's devices, turning this browser on (the consent), confirming it when the
 * site opens, and turning one off. The account and the session come from the session, so no route
 * names them. Every answer is `Cache-Control: no-store`. Logs codes only, never a push address or a
 * key. The contract for the site is in docs/modules/notifications/customer-push.md.
 */
@ApiTags('notifications')
@RoutePopulation('customer')
@ReadsSession()
@Controller('notifications/me/push')
export class CustomerPushController {
  readonly #logger = new Logger('CustomerPushController');

  constructor(
    private readonly list: ListOwnCustomerPushDevices,
    private readonly turnOn: TurnOnCustomerPushDevice,
    private readonly confirm: ConfirmCustomerPushDevice,
    private readonly turnOff: TurnOffCustomerPushDevice,
    private readonly stop: StopOwnCustomerPush,
  ) {}

  @Get()
  @ApiOperation({ summary: 'The public key to subscribe with, the consent and the own devices' })
  @ApiOkResponse({ type: OwnCustomerPushDevicesBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async own(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer('list', context, await this.list.execute(context, {}));
  }

  @Post('devices')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Turn marketing notifications on for this browser',
    description:
      'Only after the buyer used the switch: it records their consent with the version of the words shown. The same browser again renews its device.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: TurnOnCustomerPushDeviceBody })
  @ApiOkResponse({ type: CustomerPushDeviceBody })
  @ApiBadRequestResponse({ ...ERROR, description: `${FIELDS}; wording one-of` })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'notifications.push-device-limit: the buyer has 10 devices; turn one off first. notifications.conflict: turned off meanwhile',
  })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'request.body-unsupported' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'notifications.push-unavailable (off in this Market) or access.unavailable',
  })
  async on(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const closed = closedBody(request, body, ['endpoint', 'keys', 'wording']);
    if (closed !== null) throw closed;
    const { endpoint, keys, wording } = body as Partial<TurnOnCustomerPushDeviceBody>;
    const device = deviceOf(request.get('user-agent'));
    const result = await this.turnOn.execute(context, { endpoint, keys, wording, device });
    return this.answer('on', context, result);
  }

  @Post('devices/confirm')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Keep this browser’s notifications for another 90 days',
    description:
      'Sent when the site opens in a browser with a subscription. It never adds a device or gives consent: on notifications.push-device-not-found the browser drops its subscription.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ConfirmCustomerPushDeviceBody })
  @ApiOkResponse({ type: CustomerPushDeviceBody })
  @ApiBadRequestResponse({ ...ERROR, description: FIELDS })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'notifications.push-device-not-found' })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'request.body-unsupported' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'notifications.push-unavailable (off in this Market) or access.unavailable',
  })
  async renew(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const closed = closedBody(request, body, ['endpoint', 'keys']);
    if (closed !== null) throw closed;
    const { endpoint, keys } = body as Partial<ConfirmCustomerPushDeviceBody>;
    const device = deviceOf(request.get('user-agent'));
    const result = await this.confirm.execute(context, { endpoint, keys, device });
    return this.answer('confirm', context, result);
  }

  @Delete('devices/:deviceId')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Turn marketing notifications off for one of the own devices',
    description: 'With the last device the consent is withdrawn. Works while the Market is off.',
  })
  @ApiParam({ name: 'deviceId', format: 'uuid' })
  @ApiHeader(CSRF)
  @ApiNoContentResponse()
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({
    ...ERROR,
    description: 'notifications.push-device-not-found (already off, unknown or not the own)',
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async off(
    @Call() context: CallContext,
    @Param('deviceId') deviceId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    this.answer('off', context, await this.turnOff.execute(context, { deviceId }));
  }

  @Delete()
  @HttpCode(204)
  @ApiOperation({
    summary: 'Stop marketing notifications on every device and withdraw the consent',
    description: 'Safe to repeat. Works while the Market is off.',
  })
  @ApiHeader(CSRF)
  @ApiNoContentResponse()
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async offEverywhere(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    this.answer('stop', context, await this.stop.execute(context, {}));
  }

  /** The value of a result, or its refusal as an HTTP error; logs which. */
  private answer<T>(
    route: string,
    context: CallContext,
    result: Result<T, { readonly code: string }>,
  ): T {
    this.#logger.log({
      msg: `notifications.customer-push-${route}-route`,
      outcome: result.ok ? 'done' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
