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
import { CountReviewQueue } from '../application/use-cases/count-review-queue.use-case';
import { ExportReviewQueue } from '../application/use-cases/export-review-queue.use-case';
import {
  ListReviewQueue,
  REVIEW_EXPORT_COLUMNS,
  REVIEW_LIST_SORTS,
  REVIEW_LIST_VIEWS,
} from '../application/use-cases/list-review-queue.use-case';
import { REVIEW_REASONS } from '../application/ports/review-queue.repository';
import {
  ReviewListCountsBody,
  ReviewListPageBody,
  reviewListPageBody,
} from './admin-promotion-review-list.dto';
import { refusal } from './http-answers';

const ERROR = { type: Object };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const DENIED = {
  ...ERROR,
  description: 'access.denied: no promotions.promotion.manage, or an acting-as session',
};
const DISABLED = { ...ERROR, description: 'promotions.disabled' };
const UNAVAILABLE = { ...ERROR, description: 'promotions.unavailable' };

const Q = {
  name: 'q',
  required: false,
  description: "Part of the promotion's name, or the start of its code.",
};
const REASON = {
  name: 'reason',
  required: false,
  description: `Why it is here, comma-separated: ${REVIEW_REASONS.join(', ')}.`,
};
const TYPE = { name: 'type', required: false, description: 'Promotion types, comma-separated.' };
const SELLER = { name: 'seller', required: false, description: 'One seller id.' };
const VIEW = { name: 'view', required: false, enum: [...REVIEW_LIST_VIEWS] };
const SORT = { name: 'sort', required: false, enum: [...REVIEW_LIST_SORTS] };
const DIRECTION = { name: 'direction', required: false, enum: ['asc', 'desc'] };

/**
 * The review queue of seller promotions as a super list (marketing plan PR 0.5): the page, the tab
 * counts and the file. One entry and its decision are routes of `AdminPromotionsController`.
 * Thin adapters over the use cases; every answer is `Cache-Control: no-store`, and a log line holds
 * codes only, never a promotion's name, code or note.
 */
@ApiTags('promotions')
@RoutePopulation('admin')
@ReadsSession()
@Controller('promotions/admin/reviews/list')
export class AdminPromotionReviewListController {
  readonly #logger = new Logger('AdminPromotionReviewListController');

  constructor(
    private readonly list: ListReviewQueue,
    private readonly count: CountReviewQueue,
    private readonly exportList: ExportReviewQueue,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The review queue of seller promotions as a super list (admin)',
    description:
      'Needs promotions.promotion.manage. Tabs by decision, search, filters, sort (who waits ' +
      'longest first) and page numbers or Previous and Next. `promotion.updatedAt` is the ' +
      '`promotionVersion` of a decision.',
  })
  @ApiQuery(VIEW)
  @ApiQuery(Q)
  @ApiQuery(REASON)
  @ApiQuery(TYPE)
  @ApiQuery(SELLER)
  @ApiQuery(SORT)
  @ApiQuery(DIRECTION)
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100; default 25.' })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiOkResponse({ type: ReviewListPageBody })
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
    return reviewListPageBody(this.settle('promotions.review-list-route', context, result));
  }

  @Get('counts')
  @ApiOperation({
    summary: 'How many entries each tab of the review queue holds (admin)',
    description:
      'Needs promotions.promotion.manage. Under the same search and filters as the list.',
  })
  @ApiQuery(Q)
  @ApiQuery(REASON)
  @ApiQuery(TYPE)
  @ApiQuery(SELLER)
  @ApiOkResponse({ type: ReviewListCountsBody })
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
    return this.settle('promotions.review-counts-route', context, result);
  }

  @Get('export')
  @ApiOperation({
    summary: 'The review queue as a CSV or XLSX file (admin)',
    description:
      'Needs promotions.promotion.manage. The ids, name and code are always there; `columns` ' +
      `adds ${REVIEW_EXPORT_COLUMNS.join(', ')} (comma-separated). The rows are \`ids\` (at ` +
      'most 200; one that is not an entry of the Market refuses the whole file as not found) or ' +
      'the tab, filters and sort of the list, at most 10,000. A CSV cell that starts like a ' +
      'formula is guarded.',
  })
  @ApiQuery({ name: 'format', required: false, enum: ['csv', 'xlsx'] })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiQuery(VIEW)
  @ApiQuery(Q)
  @ApiQuery(REASON)
  @ApiQuery(TYPE)
  @ApiQuery(SELLER)
  @ApiQuery(SORT)
  @ApiQuery(DIRECTION)
  @ApiProduces('text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @ApiOkResponse({ description: 'promotion-reviews-<date>.csv or .xlsx, as an attachment' })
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
      'promotions.review-export-route',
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
        msg: 'promotions.review-export-route',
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
