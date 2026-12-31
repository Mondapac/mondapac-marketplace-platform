import { Controller, Get, Logger, Param, Query, Res } from '@nestjs/common';
import type { HttpException } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiProperty,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { EXPORT_FORMATS, writeChunks } from '../../../platform/list-export';
import { ExportSellerActivity } from '../application/use-cases/export-seller-activity.use-case';
import {
  ListSellerActivity,
  type SellerActivityPage,
} from '../application/use-cases/list-seller-activity.use-case';
import {
  SELLER_ACTIVITY_AREA_IDS,
  SELLER_ACTIVITY_EXPORT_COLUMNS,
  SELLER_ACTIVITY_VIEWS,
} from '../domain/seller-activity';
import { fail } from './my-file.answer';
import { SellersErrorBody } from './my-file.dto';

const STATUS: Readonly<Record<string, number>> = {
  'validation.failed': 400,
  'file.not-found': 404,
  'sellers.activity-row-not-found': 404,
  'batch.too-large': 413,
};

function errorOf(error: {
  readonly code: string;
  readonly fields?: readonly { readonly path: string; readonly code: string }[];
  readonly max?: number;
  readonly total?: number;
}): HttpException {
  if (error.code in ACCESS_DENIED_STATUS) {
    return fail(ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS], error.code);
  }
  if (error.code === 'validation.failed') {
    return fail(400, error.code, { fields: error.fields ?? [] });
  }
  if (error.code === 'batch.too-large') {
    return fail(413, error.code, {
      max: error.max,
      ...(error.total === undefined ? {} : { total: error.total }),
    });
  }
  return fail(STATUS[error.code] ?? 503, error.code);
}

class SellerActivityActorBody {
  @ApiProperty({ enum: ['staff', 'person', 'system', 'sign-up'] }) kind!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'An admin’s display name for `staff`; null for anyone else.',
  })
  name!: string | null;
}

class SellerActivityItemBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ description: 'An instant in UTC (ISO 8601).' }) occurredAt!: string;
  @ApiProperty({ type: SellerActivityActorBody }) actor!: SellerActivityActorBody;
  @ApiProperty({ description: 'An admin acted as the seller.' }) actingAs!: boolean;
  @ApiProperty({ description: 'The action code, `<module>.<subject>.<verb>`.' }) action!: string;
  @ApiProperty({ enum: SELLER_ACTIVITY_AREA_IDS }) area!: string;
  @ApiProperty({ type: [String], description: 'Names of the fields changed; never a value.' })
  fields!: string[];
}

class SellerActivityCountsBody {
  @ApiProperty() all!: number;
  @ApiProperty() people!: number;
  @ApiProperty() system!: number;
}

export class SellerActivityPageBody {
  @ApiProperty({ type: [SellerActivityItemBody] }) items!: SellerActivityItemBody[];
  @ApiProperty({ nullable: true, type: Number, description: 'Null with Previous and next.' })
  total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;
  @ApiProperty({ type: SellerActivityCountsBody }) counts!: SellerActivityCountsBody;
}

const bodyOf = (page: SellerActivityPage): SellerActivityPageBody => ({
  items: page.items.map((item) => ({
    id: item.id,
    occurredAt: item.occurredAt.toString(),
    actor: { kind: item.actor.kind, name: item.actor.name },
    actingAs: item.actingAs,
    action: item.action,
    area: item.area,
    fields: [...item.fields],
  })),
  total: page.total,
  page: page.page,
  pageSize: page.pageSize,
  paging: page.paging,
  hasNext: page.hasNext,
  counts: { ...page.counts },
});

/**
 * The Activity tab of the admin seller page over HTTP (seller page v2, phase 9). A thin adapter:
 * the admin session authenticates; the use cases' gate (`sellers.seller-activity.view`, protected)
 * decides who may read. `Cache-Control: no-store`, errors included.
 */
@ApiTags('sellers')
@RoutePopulation('admin')
@Controller('sellers/admin')
export class SellerActivityController {
  readonly #logger = new Logger('SellerActivityController');

  constructor(
    private readonly list: ListSellerActivity,
    private readonly download: ExportSellerActivity,
  ) {}

  @Get(':sellerId/activity')
  @ReadsSession()
  @ApiOperation({
    summary: 'One seller’s activity as a super list (admin)',
    description:
      'Needs sellers.seller-activity.view (protected). The audit rows of every module whose ' +
      'target is this seller, and with security.audit-log.view also the rows of other records that ' +
      'name this seller: when, who (an admin by name; anyone else unnamed), the action, its ' +
      'area and the names of the fields it changed. Never a value or a reason text. Views ' +
      '(all, people, system) with counts, `area`, `q` (text inside the action code), `from`/`to`, ' +
      'sort occurred or action with direction, page numbers with a total (`paging=pages`) or ' +
      'Previous/Next without one (`paging=prev-next`).',
  })
  @ApiQuery({ name: 'view', required: false, enum: SELLER_ACTIVITY_VIEWS })
  @ApiQuery({ name: 'area', required: false, enum: SELLER_ACTIVITY_AREA_IDS })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'sort', required: false, enum: ['occurred', 'action'] })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100; default 25.' })
  @ApiOkResponse({ type: SellerActivityPageBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ type: SellersErrorBody, description: 'session.invalid' })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'file.not-found' })
  async activity(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SellerActivityPageBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.list.execute(context, { ...numbersOf(query), sellerId });
    this.#log('sellers.seller-activity-route', context, result.ok ? 'listed' : result.error.code);
    if (!result.ok) throw errorOf(result.error);
    return bodyOf(result.value);
  }

  @Get(':sellerId/activity/export')
  @ReadsSession()
  @ApiOperation({
    summary: 'Export one seller’s activity as a file (admin)',
    description:
      'Needs sellers.seller-activity.view (protected). `format` csv (default) or xlsx. `columns` ' +
      `is the comma-separated optional columns in the order shown (${SELLER_ACTIVITY_EXPORT_COLUMNS.join(', ')}); ` +
      'when, who, action and fields changed are always there. The rows are `ids` (at most 200; ' +
      'a row that is not this seller’s refuses the whole file) or the list’s selector keys, at ' +
      'most 10,000 (batch.too-large). Audited as sellers.seller-activity.exported.',
  })
  @ApiQuery({ name: 'format', required: false, enum: EXPORT_FORMATS })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiOkResponse({ description: 'seller-activity-<date>.csv or .xlsx, as an attachment' })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ type: SellersErrorBody, description: 'session.invalid' })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({
    type: SellersErrorBody,
    description: 'file.not-found or sellers.activity-row-not-found',
  })
  @ApiPayloadTooLargeResponse({ type: SellersErrorBody, description: 'batch.too-large' })
  async activityExport(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.download.execute(context, { ...query, sellerId });
    this.#log(
      'sellers.seller-activity-export-route',
      context,
      result.ok ? 'export' : result.error.code,
    );
    if (!result.ok) {
      const error = errorOf(result.error);
      response
        .status(error.getStatus())
        .setHeader('Cache-Control', 'no-store')
        .json(error.getResponse());
      return;
    }
    const { filename, contentType, chunks } = result.value;
    response.status(200);
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await writeChunks(response, chunks);
    } catch {
      this.#log('sellers.seller-activity-export-route', context, 'stream-failed');
      response.destroy();
    }
  }

  #log(msg: string, context: CallContext, outcome: string): void {
    this.#logger.log({
      msg,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}

/** `page` and `pageSize` become numbers (or -1, which the use case refuses). */
function numbersOf(query: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...query };
  for (const key of ['page', 'pageSize']) {
    const value = out[key];
    if (value !== undefined) {
      out[key] = typeof value === 'string' && /^[0-9]{1,6}$/.test(value) ? Number(value) : -1;
    }
  }
  return out;
}
