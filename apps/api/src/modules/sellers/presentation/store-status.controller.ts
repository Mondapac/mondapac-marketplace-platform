import { Body, Controller, Get, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { MayPollInBackground } from '../../../platform/call-context/background-poll';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  StoreClosingPreview,
  type ClosingPlan,
} from '../application/use-cases/store-closing-preview.use-case';
import { StoreClosingSave } from '../application/use-cases/store-closing-save.use-case';
import { StoreStatusEnd } from '../application/use-cases/store-status-end.use-case';
import {
  StoreStatusRead,
  type StoreStatusView,
} from '../application/use-cases/store-status-read.use-case';
import { StoreStatusSetShort } from '../application/use-cases/store-status-set.use-case';
import { PAUSE_REASONS } from '../domain/store-status';
import { errorOf, fail, type MyFileError } from './my-file.answer';
import { isRecord, unknownFields } from './my-file.body';
import { SellersErrorBody } from './my-file.dto';
import { StoreHoursLimitsBody } from './store-hours.controller';

const MINUTES = {
  type: Number,
  nullable: true,
  description:
    'How long, from now. null: until latestShortEnd, the first opening on a later date (and never ' +
    'over limits.pauseMaxMinutes).',
} as const;

export class SetStoreBusyRequest {
  @ApiProperty(MINUTES) minutes!: number | null;
  @ApiProperty({ description: 'One of limits.busyStepsMinutes.' }) extraMinutes!: number;
}

export class PauseStoreRequest {
  @ApiProperty(MINUTES) minutes!: number | null;
  @ApiProperty({ enum: PAUSE_REASONS, description: 'For Mondapac; buyers never see it.' })
  reason!: string;
}

export class EndStoreStatusRequest {
  @ApiProperty({ description: 'The busy time, pause or closing that was shown.' }) id!: string;
}

export class StoreClosingDatesRequest {
  @ApiProperty({ example: '2027-03-20', description: 'A local date of the store; today or later.' })
  firstDate!: string;
  @ApiProperty({ example: '2027-03-22', description: 'The last closed date.' }) lastDate!: string;
}

export class CloseStoreRequest extends StoreClosingDatesRequest {
  @ApiProperty({
    type: String,
    nullable: true,
    maxLength: 140,
    description: 'Public, one line: what buyers read. null: none.',
  })
  message!: string | null;
  @ApiProperty({ description: 'From the preview of the same dates.' }) confirmation!: string;
}

export class StoreShortStatusBody {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['busy', 'paused'] }) kind!: string;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ format: 'date-time' }) until!: string;
  @ApiProperty({ type: Number, nullable: true, description: 'Busy only.' })
  extraMinutes!: number | null;
  @ApiProperty({ type: String, enum: PAUSE_REASONS, nullable: true, description: 'Paused only.' })
  reason!: string | null;
}

export class StoreClosedDaysBody {
  @ApiProperty() id!: string;
  @ApiProperty({ example: '2027-03-20' }) firstDate!: string;
  @ApiProperty({ example: '2027-03-22' }) lastDate!: string;
  @ApiProperty({ type: String, nullable: true }) message!: string | null;
}

export class StoreOpenTimeBody {
  @ApiProperty({ format: 'date-time' }) start!: string;
  @ApiProperty({ format: 'date-time' }) end!: string;
}

export class StoreStatusBody {
  @ApiProperty({
    description:
      "The Market's switch: false, the status has no effect on orders and no page shows it.",
  })
  enabled!: boolean;
  @ApiProperty({ description: "The store's own IANA time zone." }) zone!: string;
  @ApiProperty({
    enum: ['open', 'busy', 'paused', 'closed'],
    description: 'What the store set; open says nothing about the hours (openNow does).',
  })
  status!: string;
  @ApiProperty({ description: 'Whether it is inside its opening hours and not paused or closed.' })
  openNow!: boolean;
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When status or openNow changes by itself; read again then.',
  })
  changesAt!: string | null;
  @ApiProperty({ type: StoreShortStatusBody, nullable: true })
  shortStatus!: StoreShortStatusBody | null;
  @ApiProperty({
    type: StoreClosedDaysBody,
    nullable: true,
    description: 'In force (firstDate is today or before) or planned.',
  })
  closedDays!: StoreClosedDaysBody | null;
  @ApiProperty({ format: 'date-time', description: 'What minutes: null stands for now.' })
  latestShortEnd!: string;
  @ApiProperty({
    type: [StoreOpenTimeBody],
    description:
      'The open time from now, in order, as if no busy time or pause ran: up to and including the ' +
      'first stretch that ends after latestShortEnd. A store paused until T is back at the first ' +
      'open instant from T on. Empty: no opening ahead.',
  })
  openTimes!: StoreOpenTimeBody[];
  @ApiProperty({ type: StoreHoursLimitsBody }) limits!: StoreHoursLimitsBody;
}

export class DeliveryWindowBody {
  @ApiProperty({ format: 'date-time' }) start!: string;
  @ApiProperty({ format: 'date-time' }) end!: string;
}

export class StoreOpenOrderBody {
  @ApiProperty() reference!: string;
  @ApiProperty({ enum: ['pickup', 'instant', 'same_day', 'scheduled'] }) deliveryMethod!: string;
  @ApiProperty({ type: DeliveryWindowBody, nullable: true })
  deliveryWindow!: DeliveryWindowBody | null;
  @ApiProperty() accepted!: boolean;
  @ApiProperty() ready!: boolean;
}

export class StoreClosingPreviewBody {
  @ApiProperty({ example: '2027-03-20' }) firstDate!: string;
  @ApiProperty({ example: '2027-03-22' }) lastDate!: string;
  @ApiProperty({
    type: [StoreOpenOrderBody],
    description: 'Oldest first, at most 100; total counts all of them.',
  })
  orders!: StoreOpenOrderBody[];
  @ApiProperty() total!: number;
  @ApiProperty({ description: 'There are more open orders than were looked at.' }) more!: boolean;
  @ApiProperty({ description: 'Send it back to close.' }) confirmation!: string;
}

const NO_STORE = 'no-store';
/** The most orders one preview lists; the confirmation and the total cover all of them. */
const PREVIEW_ORDERS_MAX = 100;

const statusBody = (view: StoreStatusView): StoreStatusBody => {
  const { shortStatus: short, closedDays: closed } = view;
  return {
    enabled: view.enabled,
    zone: view.zone,
    status: view.state.status,
    openNow: view.state.openNow,
    changesAt: view.state.changesAt?.toString() ?? null,
    shortStatus:
      short === null
        ? null
        : {
            id: short.id,
            kind: short.kind,
            startsAt: short.startsAt.toString(),
            until: short.until.toString(),
            extraMinutes: short.kind === 'busy' ? short.extraMinutes : null,
            reason: short.reason,
          },
    closedDays:
      closed === null
        ? null
        : {
            id: closed.id,
            firstDate: closed.firstDate.toString(),
            lastDate: closed.lastDate.toString(),
            message: closed.message,
          },
    latestShortEnd: view.latestShortEnd.toString(),
    openTimes: view.openTimes.map(({ start, end }) => ({
      start: start.toString(),
      end: end.toString(),
    })),
    limits: { ...view.limits, busyStepsMinutes: [...view.limits.busyStepsMinutes] },
  };
};

const previewBody = (plan: ClosingPlan): StoreClosingPreviewBody => ({
  firstDate: plan.closing.firstDate.toString(),
  lastDate: plan.closing.lastDate.toString(),
  orders: plan.orders.slice(0, PREVIEW_ORDERS_MAX).map((order) => ({
    reference: order.reference,
    deliveryMethod: order.deliveryMethod,
    deliveryWindow:
      order.deliveryWindow === null
        ? null
        : {
            start: order.deliveryWindow.start.toString(),
            end: order.deliveryWindow.end.toString(),
          },
    accepted: order.accepted,
    ready: order.ready,
  })),
  total: plan.orders.length,
  more: plan.more,
  confirmation: plan.confirmation,
});

/**
 * The status of the store over HTTP (ADR-0064; seller panel upgrade PR 1.1). Any member of the team
 * reads it; a change needs `sellers.store-status.manage`. No route takes a seller id: the seller is
 * the session's own.
 */
@ApiTags('sellers')
@RoutePopulation('seller')
@ReadsSession()
@Controller('sellers/store-status')
@ApiUnauthorizedResponse({ type: SellersErrorBody, description: 'session.invalid' })
@ApiForbiddenResponse({ type: SellersErrorBody, description: 'request.csrf or access.denied' })
@ApiServiceUnavailableResponse({
  type: SellersErrorBody,
  description: 'sellers.unavailable or access.unavailable',
})
export class StoreStatusController {
  readonly #logger = new Logger('StoreStatusController');

  constructor(
    private readonly read: StoreStatusRead,
    private readonly set: StoreStatusSetShort,
    private readonly end: StoreStatusEnd,
    private readonly preview: StoreClosingPreview,
    private readonly close: StoreClosingSave,
  ) {}

  @Get()
  @MayPollInBackground()
  @ApiOperation({
    summary: 'What the store is doing now',
    description:
      "Any member of an approved seller's team. With `x-background-poll: 1` the read does not count " +
      'as activity of the session (the panel sends it for a support visit).',
  })
  @ApiOkResponse({ type: StoreStatusBody })
  async get(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StoreStatusBody> {
    response.setHeader('Cache-Control', NO_STORE);
    const result = await this.read.execute(context, {});
    return statusBody(this.settle('sellers.store-status-read', context, response, result));
  }

  @Post('busy')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Set the store busy: new orders get more preparation time',
    description:
      'From now; takes the place of a busy time or pause that runs. store-status.closed-now while ' +
      'the store is closed for days. Needs sellers.store-status.manage. Audited; no event.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: SetStoreBusyRequest })
  @ApiOkResponse({ type: StoreStatusBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiConflictResponse({
    type: SellersErrorBody,
    description: 'store-status.closed-now or store-hours.switched-off',
  })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ type: SellersErrorBody, description: 'request.throttled' })
  async setBusy(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<StoreStatusBody> {
    const msg = 'sellers.store-status-busy';
    const sent = this.bodyOf(msg, context, request, response, body, ['minutes', 'extraMinutes']);
    const result = await this.set.execute(context, { ...sent, kind: 'busy' });
    return statusBody(this.settle(msg, context, response, result));
  }

  @Post('pause')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Pause the store: no new fast orders until it ends',
    description:
      'From now; takes the place of a busy time or pause that runs. store-status.closed-now while ' +
      'the store is closed for days. Needs sellers.store-status.manage. Audited; no event.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: PauseStoreRequest })
  @ApiOkResponse({ type: StoreStatusBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiConflictResponse({
    type: SellersErrorBody,
    description: 'store-status.closed-now or store-hours.switched-off',
  })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ type: SellersErrorBody, description: 'request.throttled' })
  async pause(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<StoreStatusBody> {
    const msg = 'sellers.store-status-pause';
    const sent = this.bodyOf(msg, context, request, response, body, ['minutes', 'reason']);
    const result = await this.set.execute(context, { ...sent, kind: 'paused' });
    return statusBody(this.settle(msg, context, response, result));
  }

  @Post('end')
  @HttpCode(200)
  @ApiOperation({
    summary: 'End a busy time, a pause or a closing now',
    description:
      'Names the one that was shown; conflict.stale when it has passed or was replaced. Needs ' +
      'sellers.store-status.manage. Audited; no event.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: EndStoreStatusRequest })
  @ApiOkResponse({ type: StoreStatusBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiConflictResponse({ type: SellersErrorBody, description: 'conflict.stale (read and retry)' })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ type: SellersErrorBody, description: 'request.throttled' })
  async endStatus(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<StoreStatusBody> {
    const msg = 'sellers.store-status-end';
    const sent = this.bodyOf(msg, context, request, response, body, ['id']);
    const result = await this.end.execute(context, sent);
    return statusBody(this.settle(msg, context, response, result));
  }

  @Post('closing/preview')
  @HttpCode(200)
  @ApiOperation({
    summary: 'The open orders the store still has on the days it wants to close',
    description:
      'Writes nothing. The answer carries the confirmation to close with. For a store closed today ' +
      'firstDate stays the first date of that closing. Needs sellers.store-status.manage.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: StoreClosingDatesRequest })
  @ApiOkResponse({ type: StoreClosingPreviewBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ type: SellersErrorBody, description: 'request.throttled' })
  async previewClosing(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<StoreClosingPreviewBody> {
    const msg = 'sellers.store-closing-preview';
    const sent = this.bodyOf(msg, context, request, response, body, ['firstDate', 'lastDate']);
    const result = await this.preview.execute(context, sent);
    return previewBody(this.settle(msg, context, response, result));
  }

  @Post('closing')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Close the store for days',
    description:
      'From today: at once, and a busy time or pause ends. Takes the place of a planned closing; a ' +
      'store closed today can only change lastDate. Cancels no order. validation.failed codes: ' +
      'before-first, past, too-far, closed-now, closed-too-long (with closed special days beside it, ' +
      'over limits.closedDaysMax), too-little-open-time. store-status.orders-changed: preview ' +
      'again. Needs sellers.store-status.manage. Audited; no event.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: CloseStoreRequest })
  @ApiOkResponse({ type: StoreStatusBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiConflictResponse({
    type: SellersErrorBody,
    description: 'store-status.orders-changed or store-hours.switched-off',
  })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ type: SellersErrorBody, description: 'request.throttled' })
  async closeForDays(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<StoreStatusBody> {
    const msg = 'sellers.store-closing-save';
    const fields = ['firstDate', 'lastDate', 'message', 'confirmation'];
    const sent = this.bodyOf(msg, context, request, response, body, fields);
    const result = await this.close.execute(context, sent);
    return statusBody(this.settle(msg, context, response, result));
  }

  /** The body as sent, with exactly these fields; anything else is refused before the use case. */
  private bodyOf(
    msg: string,
    context: CallContext,
    request: Request,
    response: Response,
    body: unknown,
    fields: readonly string[],
  ): Record<string, unknown> {
    response.setHeader('Cache-Control', NO_STORE);
    if (request.is('application/json') !== 'application/json') {
      this.log(msg, context, 'request.body-unsupported');
      throw fail(415, 'request.body-unsupported');
    }
    const problems = isRecord(body)
      ? [
          ...unknownFields(body, fields),
          ...fields
            .filter((path) => body[path] === undefined)
            .map((path) => ({ path, code: 'required' })),
        ]
      : [{ path: '', code: 'type' }];
    if (problems.length > 0) {
      this.log(msg, context, 'validation.failed');
      throw fail(400, 'validation.failed', { fields: problems });
    }
    return body as Record<string, unknown>;
  }

  private settle<T>(
    msg: string,
    context: CallContext,
    response: Response,
    result: Result<T, MyFileError>,
  ): T {
    this.log(msg, context, result.ok ? 'done' : result.error.code);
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
