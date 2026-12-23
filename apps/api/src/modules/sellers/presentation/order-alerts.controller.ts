import { Body, Controller, Get, HttpCode, Logger, Put, Query, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import {
  changeHistoryBody,
  changeHistoryInputOf,
  type ChangeHistoryBody,
} from '../../../platform/audit/change-trail';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { OrderAlertsHistory } from '../application/use-cases/order-alerts-history.use-case';
import {
  OrderAlertsRead,
  type OrderAlertsView,
} from '../application/use-cases/order-alerts-read.use-case';
import { OrderAlertsSave } from '../application/use-cases/order-alerts-save.use-case';
import { ORDER_ALERT_TONES, ORDER_ALERT_VOLUMES } from '../domain/order-alerts';
import { errorOf, fail, type MyFileError } from './my-file.answer';
import { isRecord, unknownFields } from './my-file.body';
import { SellersErrorBody } from './my-file.dto';

export class ShopOrderAlertsBody {
  @ApiProperty({ enum: ORDER_ALERT_TONES, nullable: true, description: 'null: as the platform.' })
  tone!: string | null;
  @ApiProperty({ enum: ORDER_ALERT_VOLUMES, nullable: true, description: 'null: as the platform.' })
  volume!: string | null;
  @ApiProperty({
    nullable: true,
    description: 'Rings until the order is answered; false: once per order; null: as the platform.',
  })
  repeat!: boolean | null;
  @ApiProperty({
    description: "Whether the team's phones are told of an order, while the platform allows it.",
  })
  phoneNotifications!: boolean;
}

export class SaveOrderAlertsRequest extends ShopOrderAlertsBody {
  @ApiProperty({ required: false, description: 'On or off; left out, the saved one stays.' })
  declare phoneNotifications: boolean;
  @ApiProperty({ description: 'The version they were read at (stale: conflict.stale).' })
  expectedVersion!: number;
}

export class OrderAlertsInForceBody {
  @ApiProperty({ enum: ORDER_ALERT_TONES }) tone!: string;
  @ApiProperty({ enum: ORDER_ALERT_VOLUMES }) volume!: string;
  @ApiProperty() repeat!: boolean;
  @ApiProperty({ description: 'Seconds between rings in the first two minutes of an order.' })
  firstSeconds!: number;
  @ApiProperty({ description: 'Seconds between rings after them.' }) laterSeconds!: number;
  @ApiProperty({ description: 'Minutes the Silence button keeps quiet.' }) silenceMinutes!: number;
  @ApiProperty({ description: 'Whether a shop or a device may turn the order sound off.' })
  sellerMayTurnOff!: boolean;
  @ApiProperty({ description: 'Whether the platform has the Counter screen open for shops.' })
  counterScreen!: boolean;
  @ApiProperty({ description: 'Whether phones are told of an order (Web Push).' })
  phoneNotifications!: boolean;
}

export class OrderAlertsBody {
  @ApiProperty({ description: 'Name this as expectedVersion in the next save (0: never saved).' })
  version!: number;
  @ApiProperty({ type: ShopOrderAlertsBody }) shop!: ShopOrderAlertsBody;
  @ApiProperty({ type: OrderAlertsInForceBody, description: 'What the platform set.' })
  platform!: OrderAlertsInForceBody;
  @ApiProperty({
    type: OrderAlertsInForceBody,
    description: 'What a device of the shop that chose nothing for itself rings by.',
  })
  inForce!: OrderAlertsInForceBody;
}

const FIELDS = ['expectedVersion', 'tone', 'volume', 'repeat', 'phoneNotifications'] as const;
const NO_STORE = 'no-store';

const inForceBody = (alerts: OrderAlertsView['inForce']): OrderAlertsInForceBody => ({
  tone: alerts.tone,
  volume: alerts.volume,
  repeat: alerts.repeat,
  firstSeconds: alerts.firstSeconds,
  laterSeconds: alerts.laterSeconds,
  silenceMinutes: alerts.silenceMinutes,
  sellerMayTurnOff: alerts.sellerMayTurnOff,
  counterScreen: alerts.counterScreen,
  phoneNotifications: alerts.phoneNotifications,
});

const bodyOf = ({ version, shop, platform, inForce }: OrderAlertsView): OrderAlertsBody => ({
  version,
  shop: {
    tone: shop.tone,
    volume: shop.volume,
    repeat: shop.repeat,
    phoneNotifications: shop.phoneNotifications,
  },
  platform: inForceBody(platform),
  inForce: inForceBody(inForce),
});

/**
 * The shop's own Order alerts over HTTP (panel sound, phase 1). Any member of the team reads them:
 * every member's panel rings by them. Saving and the history need `sellers.store-settings.edit`. No
 * route takes a seller id: the seller is the session's own.
 */
@ApiTags('sellers')
@RoutePopulation('seller')
@ReadsSession()
@Controller('sellers/store-settings/order-alerts')
export class OrderAlertsController {
  readonly #logger = new Logger('OrderAlertsController');

  constructor(
    private readonly read: OrderAlertsRead,
    private readonly save: OrderAlertsSave,
    private readonly history: OrderAlertsHistory,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'How the shop rings for a waiting order',
    description:
      "Any member of an approved seller's team: the shop's own choices, what the platform set, " +
      'and what is in force.',
  })
  @ApiOkResponse({ type: OrderAlertsBody })
  @ApiUnauthorizedResponse({ type: SellersErrorBody, description: 'session.invalid' })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: SellersErrorBody, description: 'sellers.unavailable' })
  async get(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OrderAlertsBody> {
    response.setHeader('Cache-Control', NO_STORE);
    const result = await this.read.execute(context, {});
    return bodyOf(this.settle('sellers.order-alerts-read', context, response, result, 'read'));
  }

  @Get('history')
  @ApiOperation({
    summary: "The changes of the shop's Order alerts",
    description:
      'Newest first, with the values before and after and who (a current member of your team by ' +
      'name). Paged with after and limit (1 to 50, default 20). Needs sellers.store-settings.edit.',
  })
  @ApiQuery({ name: 'after', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ type: SellersErrorBody, description: 'session.invalid' })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'access.denied' })
  async getHistory(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ChangeHistoryBody> {
    response.setHeader('Cache-Control', NO_STORE);
    const result = await this.history.execute(context, changeHistoryInputOf(query));
    return changeHistoryBody(
      this.settle('sellers.order-alerts-history', context, response, result, 'read'),
    );
  }

  @Put()
  @HttpCode(200)
  @ApiOperation({
    summary: "Set the shop's Order alerts",
    description:
      'All the choices, for every device of the shop; null follows the platform. repeat may not ' +
      'be turned off where the platform keeps it on (validation.failed, not-allowed). A stale ' +
      'expectedVersion is conflict.stale. Needs sellers.store-settings.edit. Audited; no event.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: SaveOrderAlertsRequest })
  @ApiOkResponse({ type: OrderAlertsBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ type: SellersErrorBody, description: 'session.invalid' })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'request.csrf or access.denied' })
  @ApiConflictResponse({ type: SellersErrorBody, description: 'conflict.stale (read and retry)' })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ type: SellersErrorBody, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({
    type: SellersErrorBody,
    description: 'sellers.unavailable or access.unavailable',
  })
  async put(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<OrderAlertsBody> {
    response.setHeader('Cache-Control', NO_STORE);
    const msg = 'sellers.order-alerts-save';
    if (request.is('application/json') !== 'application/json') {
      this.log(msg, context, 'request.body-unsupported');
      throw fail(415, 'request.body-unsupported');
    }
    const problems = isRecord(body)
      ? [
          ...unknownFields(body, FIELDS),
          ...FIELDS.filter((path) => body[path] === undefined).map((path) => ({
            path,
            code: 'required',
          })),
        ]
      : [{ path: '', code: 'type' }];
    if (problems.length > 0) {
      this.log(msg, context, 'validation.failed');
      throw fail(400, 'validation.failed', { fields: problems });
    }
    const result = await this.save.execute(context, body as SaveOrderAlertsRequest);
    return bodyOf(this.settle(msg, context, response, result, 'saved'));
  }

  private settle<T>(
    msg: string,
    context: CallContext,
    response: Response,
    result: Result<T, MyFileError>,
    okCode: string,
  ): T {
    this.log(msg, context, result.ok ? okCode : result.error.code);
    if (!result.ok) throw errorOf(result.error, response);
    return result.value;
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
