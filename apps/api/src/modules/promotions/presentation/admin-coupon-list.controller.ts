import { Controller, Get, Logger, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiProduces,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { writeChunks } from '../../../platform/list-export';
import { CountAdminCoupons } from '../application/use-cases/count-admin-coupons.use-case';
import { ExportAdminCoupons } from '../application/use-cases/export-admin-coupons.use-case';
import {
  ListAdminCoupons,
  COUPON_EXPORT_COLUMNS,
  COUPON_KINDS,
  COUPON_LIST_SORTS,
  COUPON_LIST_STATUSES,
  COUPON_LIST_VIEWS,
  COUPON_MODES,
} from '../application/use-cases/list-admin-coupons.use-case';
import { COUPON_SOURCES } from '../domain/coupon';
import {
  CouponListCountsBody,
  CouponListPageBody,
  couponListCountsBody,
  couponListPageBody,
} from './admin-coupon-list.dto';
import { refusal } from './http-answers';

const ERROR = { type: Object };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const DENIED = {
  ...ERROR,
  description:
    'access.denied: no promotions.promotion.view, an acting-as session, the cost column without ' +
    'promotions.promotion.manage, or the customer filter without customers.customers.view',
};
const DISABLED = { ...ERROR, description: 'promotions.disabled' };
const UNAVAILABLE = { ...ERROR, description: 'promotions.unavailable' };

const Q = {
  name: 'q',
  required: false,
  description: "Part of the promotion's name, or the start of its code.",
};
const KIND = {
  name: 'kind',
  required: false,
  description: `Comma-separated: ${COUPON_KINDS.join(', ')}.`,
};
const SOURCE = {
  name: 'source',
  required: false,
  description: `Personal coupons only, by why they were given; comma-separated: ${COUPON_SOURCES.join(', ')}.`,
};
const STATUS = { name: 'status', required: false, enum: [...COUPON_LIST_STATUSES] };
const MODE = { name: 'mode', required: false, enum: [...COUPON_MODES] };
const CUSTOMER = {
  name: 'customer',
  required: false,
  description: "One customer's personal coupons, by account id. Needs customers.customers.view.",
};
const VIEW = { name: 'view', required: false, enum: [...COUPON_LIST_VIEWS] };
const SORT = { name: 'sort', required: false, enum: [...COUPON_LIST_SORTS] };
const DIRECTION = { name: 'direction', required: false, enum: ['asc', 'desc'] };

/**
 * The admin Coupons super list (marketing plan PR 1.4): the page, the tab counts and the file.
 * Thin adapters over the use cases; every answer is `Cache-Control: no-store`, and a log line holds
 * codes only, never a name, a code or a customer.
 */
@ApiTags('promotions')
@RoutePopulation('admin')
@ReadsSession()
@Controller('promotions/admin/coupons/list')
export class AdminCouponListController {
  readonly #logger = new Logger('AdminCouponListController');

  constructor(
    private readonly list: ListAdminCoupons,
    private readonly count: CountAdminCoupons,
    private readonly exportList: ExportAdminCoupons,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The Coupons super list (admin)',
    description:
      "Needs promotions.promotion.view. The platform's public codes, sets of generated codes, group " +
      'codes and personal coupons, with tabs, search, filters, sort and page numbers or Previous ' +
      'and Next. A code that was generated and a coupon carry no code text: nobody can read it.',
  })
  @ApiQuery(VIEW)
  @ApiQuery(Q)
  @ApiQuery(KIND)
  @ApiQuery(SOURCE)
  @ApiQuery(STATUS)
  @ApiQuery(MODE)
  @ApiQuery(CUSTOMER)
  @ApiQuery(SORT)
  @ApiQuery(DIRECTION)
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100; default 25.' })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiOkResponse({ type: CouponListPageBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(DISABLED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async index(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.list.execute(context, { query: request.query });
    return couponListPageBody(this.settle('promotions.coupon-list-route', context, result));
  }

  @Get('counts')
  @ApiOperation({
    summary: 'How many coupons each tab of the list holds (admin)',
    description: 'Needs promotions.promotion.view. Under the same search and filters as the list.',
  })
  @ApiQuery(Q)
  @ApiQuery(KIND)
  @ApiQuery(SOURCE)
  @ApiQuery(STATUS)
  @ApiQuery(MODE)
  @ApiQuery(CUSTOMER)
  @ApiOkResponse({ type: CouponListCountsBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(DISABLED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async counts(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.count.execute(context, { query: request.query });
    return couponListCountsBody(this.settle('promotions.coupon-counts-route', context, result));
  }

  @Get('export')
  @ApiOperation({
    summary: 'The Coupons list as a CSV or XLSX file (admin)',
    description:
      'Needs promotions.promotion.view. The ids, name and code are always there; `columns` adds ' +
      `${COUPON_EXPORT_COLUMNS.join(', ')} (comma-separated; cost only with ` +
      'promotions.promotion.manage). The rows are `ids` (at most 200; one that is not a row of ' +
      'this list refuses the whole file as not found) or the tab, filters and sort of the ' +
      'list, at most 10,000. A CSV cell that starts like a formula is guarded.',
  })
  @ApiQuery({ name: 'format', required: false, enum: ['csv', 'xlsx'] })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiQuery(VIEW)
  @ApiQuery(Q)
  @ApiQuery(KIND)
  @ApiQuery(SOURCE)
  @ApiQuery(STATUS)
  @ApiQuery(MODE)
  @ApiQuery(CUSTOMER)
  @ApiQuery(SORT)
  @ApiQuery(DIRECTION)
  @ApiProduces('text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @ApiOkResponse({ description: 'coupons-<date>.csv or .xlsx, as an attachment' })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.disabled or promotions.not-found' })
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large (details.max, total)' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async download(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.exportList.execute(context, { query: request.query });
    const { filename, contentType, chunks } = this.settle(
      'promotions.coupon-export-route',
      context,
      result,
    );
    response.status(200);
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await writeChunks(response, chunks);
    } catch {
      // The status line is gone: end the connection, so the client sees a failed download.
      this.#logger.warn({
        msg: 'promotions.coupon-export-route',
        code: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
    }
  }

  private settle<T>(
    msg: string,
    context: CallContext,
    result: Result<T, { readonly code: string } & Record<string, unknown>>,
  ): T {
    this.#logger.log({
      msg,
      outcome: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
