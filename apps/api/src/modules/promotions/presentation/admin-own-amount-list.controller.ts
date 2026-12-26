import { Body, Controller, Get, HttpCode, Logger, Param, Post, Req, Res } from '@nestjs/common';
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
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { writeChunks } from '../../../platform/list-export';
import {
  ChangeOwnAmounts,
  MAX_BULK_AMOUNTS,
} from '../application/use-cases/change-own-amounts.use-case';
import { CountOwnAmounts } from '../application/use-cases/count-own-amounts.use-case';
import { ExportOwnAmounts } from '../application/use-cases/export-own-amounts.use-case';
import {
  ListOwnAmounts,
  OWN_AMOUNT_EXPORT_COLUMNS,
  OWN_AMOUNT_KINDS,
  OWN_AMOUNT_SORTS,
  OWN_AMOUNT_VIEWS,
  type OwnAmountKind,
} from '../application/use-cases/list-own-amounts.use-case';
import {
  ChangeOwnAmountsRequest,
  OwnAmountCountsBody,
  OwnAmountPageBody,
  OwnAmountsChangedBody,
  ownAmountCountsBody,
  ownAmountPageBody,
} from './admin-own-amount-list.dto';
import { closedBody, fail, refusal } from './http-answers';

const ERROR = { type: Object };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const DENIED = {
  ...ERROR,
  description: 'access.denied: no promotions.promotion.manage, or an acting-as session',
};
const DISABLED = { ...ERROR, description: 'promotions.disabled' };
const UNAVAILABLE = { ...ERROR, description: 'promotions.unavailable' };

const KIND = { name: 'kind', enum: [...OWN_AMOUNT_KINDS] };
const VIEW = {
  name: 'view',
  required: false,
  enum: [...OWN_AMOUNT_VIEWS.areas],
  description: 'unknown (areas only): an amount whose code is no service area.',
};
const Q = {
  name: 'q',
  required: false,
  description: 'Part of a name or code; for areas also a full postcode.',
};
const REGION = {
  name: 'region',
  required: false,
  description: 'Areas only: states, comma-separated.',
};
const DELIVERS = {
  name: 'delivers',
  required: false,
  enum: ['yes', 'no'],
  description: 'Areas only.',
};
const FROM = {
  name: 'amountFrom',
  required: false,
  description: 'The amount that applies is at least this, minor units.',
};
const TO = {
  name: 'amountTo',
  required: false,
  description: 'The amount that applies is at most this, minor units.',
};
const SORT = {
  name: 'sort',
  required: false,
  enum: [...OWN_AMOUNT_SORTS.areas],
  description: 'region: areas only.',
};
const DIRECTION = { name: 'direction', required: false, enum: ['asc', 'desc'] };

/**
 * "Free delivery by area" and "Free delivery by seller" (admin): the page, the tab counts, the file
 * and the bulk change. Thin adapters over the use cases; every answer is `Cache-Control: no-store`.
 */
@ApiTags('promotions')
@RoutePopulation('admin')
@ReadsSession()
@Controller('promotions/admin/free-delivery/:kind')
export class AdminOwnAmountListController {
  readonly #logger = new Logger('AdminOwnAmountListController');

  constructor(
    private readonly list: ListOwnAmounts,
    private readonly count: CountOwnAmounts,
    private readonly exportList: ExportOwnAmounts,
    private readonly change: ChangeOwnAmounts,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The areas or the sellers with their free-delivery amount (admin)',
    description:
      'Needs promotions.promotion.manage. With tabs, search, filters, sort and page numbers or ' +
      'Previous and Next. A seller that is not approved is there only with an amount of its own.',
  })
  @ApiParam(KIND)
  @ApiQuery(VIEW)
  @ApiQuery(Q)
  @ApiQuery(REGION)
  @ApiQuery(DELIVERS)
  @ApiQuery(FROM)
  @ApiQuery(TO)
  @ApiQuery(SORT)
  @ApiQuery(DIRECTION)
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100; default 25.' })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiOkResponse({ type: OwnAmountPageBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(DISABLED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async index(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('kind') kind: string,
  ): Promise<OwnAmountPageBody> {
    response.setHeader('Cache-Control', 'no-store');
    const input = { kind: kindOf(kind), query: request.query };
    const result = await this.list.execute(context, input);
    return ownAmountPageBody(this.settle('promotions.own-amount-list-route', context, result));
  }

  @Get('counts')
  @ApiOperation({
    summary: 'How many areas or sellers each tab of the list holds (admin)',
    description: 'Needs promotions.promotion.manage. Under the same search and filters.',
  })
  @ApiParam(KIND)
  @ApiQuery(Q)
  @ApiQuery(REGION)
  @ApiQuery(DELIVERS)
  @ApiQuery(FROM)
  @ApiQuery(TO)
  @ApiOkResponse({ type: OwnAmountCountsBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(DISABLED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async counts(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('kind') kind: string,
  ): Promise<OwnAmountCountsBody> {
    response.setHeader('Cache-Control', 'no-store');
    const input = { kind: kindOf(kind), query: request.query };
    const result = await this.count.execute(context, input);
    return ownAmountCountsBody(this.settle('promotions.own-amount-counts-route', context, result));
  }

  @Get('export')
  @ApiOperation({
    summary: 'The areas or the sellers with their free-delivery amount as a file (admin)',
    description:
      'Needs promotions.promotion.manage. The code or id and the name are always there; `columns` ' +
      `adds ${OWN_AMOUNT_EXPORT_COLUMNS.areas.join(', ')} (comma-separated; the first two for ` +
      'areas only). The rows are `ids` (at most 200; one that is not in the list refuses the ' +
      'whole file as not found) or the tab, filters and sort of the list. A CSV cell that starts ' +
      'like a formula is guarded.',
  })
  @ApiParam(KIND)
  @ApiQuery({ name: 'format', required: false, enum: ['csv', 'xlsx'] })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiQuery(VIEW)
  @ApiQuery(Q)
  @ApiQuery(REGION)
  @ApiQuery(DELIVERS)
  @ApiQuery(FROM)
  @ApiQuery(TO)
  @ApiQuery(SORT)
  @ApiQuery(DIRECTION)
  @ApiProduces('text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @ApiOkResponse({ description: 'free-delivery-<kind>-<date>.csv or .xlsx, as an attachment' })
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
    @Param('kind') kind: string,
  ): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    const input = { kind: kindOf(kind), query: request.query };
    const result = await this.exportList.execute(context, input);
    const { filename, contentType, chunks } = this.settle(
      'promotions.own-amount-export-route',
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
        msg: 'promotions.own-amount-export-route',
        code: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
    }
  }

  @Post('bulk')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Set or clear the free-delivery amount of many areas or sellers (admin)',
    description:
      `At most ${MAX_BULK_AMOUNTS} rows, all of them or none. Platform-funded: an amount that ends ` +
      'lower anywhere needs a fresh two-step code for promotions.free-delivery.change with the ' +
      'subject free-delivery-<version>. Audited, one entry a row with a shared batch id.',
  })
  @ApiHeader({
    name: CSRF_HEADER,
    required: true,
    description: 'Required on every unsafe route.',
  })
  @ApiParam(KIND)
  @ApiBody({ type: ChangeOwnAmountsRequest })
  @ApiOkResponse({ type: OwnAmountsChangedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied, request.csrf or step-up' })
  @ApiNotFoundResponse(DISABLED)
  @ApiConflictResponse({
    ...ERROR,
    description:
      'promotions.free-delivery-changed (the settings, the count or a row is not what was seen: ' +
      'read the list again) or promotions.invalid-state',
  })
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large (details.max, total)' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async bulk(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('kind') kind: string,
    @Body() requestBody: unknown,
  ): Promise<OwnAmountsChangedBody> {
    response.setHeader('Cache-Control', 'no-store');
    const malformed = closedBody(request, requestBody, [
      'action',
      'thresholdMinor',
      'expectedVersion',
      'ids',
      'matching',
      'expectedCount',
      'dryRun',
    ]);
    if (malformed !== null) throw malformed;
    const input = { ...(requestBody as object), kind: kindOf(kind) };
    const result = await this.change.execute(context, input);
    const { matched, changed, version } = this.settle(
      'promotions.own-amount-bulk-route',
      context,
      result,
    );
    return { matched, changed, version };
  }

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

function kindOf(raw: string): OwnAmountKind {
  const kind = OWN_AMOUNT_KINDS.find((one) => one === raw);
  if (kind === undefined) {
    throw fail(400, 'validation.failed', { fields: [{ path: 'kind', code: 'value' }] });
  }
  return kind;
}
