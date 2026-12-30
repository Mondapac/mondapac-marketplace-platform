import { Body, Controller, Get, HttpCode, Logger, Param, Post, Req, Res } from '@nestjs/common';
import {
  ApiAcceptedResponse,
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
import { CompareReferralAgain } from '../application/use-cases/compare-referral-again.use-case';
import { CountReferrals } from '../application/use-cases/count-referrals.use-case';
import { ExportReferrals } from '../application/use-cases/export-referrals.use-case';
import {
  ListReferrals,
  REFERRAL_EXPORT_COLUMNS,
  REFERRAL_LIST_SORTS,
  REFERRAL_LIST_VIEWS,
} from '../application/use-cases/list-referrals.use-case';
import { RefuseReferral } from '../application/use-cases/refuse-referral.use-case';
import { ReopenReferral } from '../application/use-cases/reopen-referral.use-case';
import { ReleaseReferral } from '../application/use-cases/release-referral.use-case';
import { REFERRAL_HOLD_REASONS, REFERRAL_REJECT_REASONS } from '../domain/credit';
import {
  RefuseReferralRequest,
  ReferralAskedBody,
  ReferralCountsBody,
  ReferralPageBody,
  ReleaseReferralRequest,
  ReopenReferralRequest,
  referralCountsBody,
  referralPageBody,
} from './admin-referral-list.dto';
import { closedBody, refusal } from './http-answers';

const ERROR = { type: Object };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const DENIED = {
  ...ERROR,
  description:
    'access.denied: no promotions.referral.view, an acting-as session, or the people column or the ' +
    'customer filter without customers.customers.view',
};
const DISABLED = { ...ERROR, description: 'promotions.disabled' };
const UNAVAILABLE = { ...ERROR, description: 'promotions.unavailable' };
const WRITE_DENIED = { ...ERROR, description: 'access.denied or request.csrf' };
const NOT_FOUND = { ...ERROR, description: 'promotions.disabled or promotions.not-found' };
const DECIDED = {
  ...ERROR,
  description: 'promotions.referral-decided (not held any more) or promotions.own-account',
};
const CSRF = { name: CSRF_HEADER, required: true, description: 'Required on every unsafe route.' };

const Q = {
  name: 'q',
  required: false,
  description:
    'The whole id of a referral or an order, or of a customer with customers.customers.view.',
};
const REASON = {
  name: 'reason',
  required: false,
  description: `Held for any of these; comma-separated: ${REFERRAL_HOLD_REASONS.join(', ')}.`,
};
const REFUSAL = {
  name: 'refusal',
  required: false,
  description: `Refused for any of these; comma-separated: ${REFERRAL_REJECT_REASONS.join(', ')}.`,
};
const CUSTOMER = {
  name: 'customer',
  required: false,
  description: 'One customer, on either side, by account id. Needs customers.customers.view.',
};
const VIEW = { name: 'view', required: false, enum: [...REFERRAL_LIST_VIEWS] };
const SORT = { name: 'sort', required: false, enum: [...REFERRAL_LIST_SORTS] };
const DIRECTION = { name: 'direction', required: false, enum: ['asc', 'desc'] };

/**
 * The admin list of buyer referrals (marketing plan PR 3.3): the page, the tab counts, the file and
 * the decisions on held ones. Thin adapters over the use cases; every answer is `Cache-Control:
 * no-store`, and a log line holds codes only, never a customer.
 */
@ApiTags('promotions')
@RoutePopulation('admin')
@ReadsSession()
@Controller('promotions/admin/referrals')
export class AdminReferralListController {
  readonly #logger = new Logger('AdminReferralListController');

  constructor(
    private readonly list: ListReferrals,
    private readonly count: CountReferrals,
    private readonly exportList: ExportReferrals,
    private readonly compareAgain: CompareReferralAgain,
    private readonly release: ReleaseReferral,
    private readonly refuse: RefuseReferral,
    private readonly reopen: ReopenReferral,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The buyer referrals (admin)',
    description:
      'Needs promotions.referral.view. With tabs, search by id, filters, sort and page numbers or ' +
      'Previous and Next. Who the two people are is only there with customers.customers.view.',
  })
  @ApiQuery(VIEW)
  @ApiQuery(Q)
  @ApiQuery(REASON)
  @ApiQuery(REFUSAL)
  @ApiQuery(CUSTOMER)
  @ApiQuery(SORT)
  @ApiQuery(DIRECTION)
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100; default 25.' })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiOkResponse({ type: ReferralPageBody })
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
    return referralPageBody(this.settle('promotions.referral-list-route', context, result));
  }

  @Get('counts')
  @ApiOperation({
    summary: 'How many buyer referrals each tab of the list holds (admin)',
    description: 'Needs promotions.referral.view. Under the same search and filters as the list.',
  })
  @ApiQuery(Q)
  @ApiQuery(REASON)
  @ApiQuery(REFUSAL)
  @ApiQuery(CUSTOMER)
  @ApiOkResponse({ type: ReferralCountsBody })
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
    return referralCountsBody(this.settle('promotions.referral-counts-route', context, result));
  }

  @Get('export')
  @ApiOperation({
    summary: 'The buyer referrals as a CSV or XLSX file (admin)',
    description:
      'Needs promotions.referral.view. The id is always there; `columns` adds ' +
      `${REFERRAL_EXPORT_COLUMNS.join(', ')} (comma-separated; people only with ` +
      'customers.customers.view). The rows are `ids` (at most 200; one that is no referral ' +
      'refuses the whole file as not found) or the tab, filters and sort of the list, at most ' +
      '10,000. A CSV cell that starts like a formula is guarded.',
  })
  @ApiQuery({ name: 'format', required: false, enum: ['csv', 'xlsx'] })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiQuery(VIEW)
  @ApiQuery(Q)
  @ApiQuery(REASON)
  @ApiQuery(REFUSAL)
  @ApiQuery(CUSTOMER)
  @ApiQuery(SORT)
  @ApiQuery(DIRECTION)
  @ApiProduces('text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @ApiOkResponse({ description: 'referrals-<date>.csv or .xlsx, as an attachment' })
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
      'promotions.referral-export-route',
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
        msg: 'promotions.referral-export-route',
        code: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
    }
  }

  @Post(':id/check')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Compare a held referral again (admin)',
    description:
      'Needs promotions.referral.decide. The worker looks at the order and the comparisons again; ' +
      '`lastCheck` of the row then says what it found. Decides nothing.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiAcceptedResponse({ type: ReferralAskedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(WRITE_DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(DECIDED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async check(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() requestBody: unknown,
  ): Promise<ReferralAskedBody> {
    response.setHeader('Cache-Control', 'no-store');
    const malformed = closedBody(request, requestBody);
    if (malformed !== null) throw malformed;
    const result = await this.compareAgain.execute(context, { referralId: id });
    return { id: this.settle('promotions.referral-check-route', context, result).referralId };
  }

  @Post(':id/release')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Release a held referral (admin)',
    description:
      'Needs promotions.referral.decide; refused in an acting-as session and to either of the two ' +
      'people. The worker checks everything once more and then gives both rewards, or puts the ' +
      'referral back with what it found (`lastCheck`). Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: ReleaseReferralRequest })
  @ApiAcceptedResponse({ type: ReferralAskedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(WRITE_DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description: `${DECIDED.description}, or promotions.referral-changed (looked at since)`,
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async releaseHeld(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() requestBody: unknown,
  ): Promise<ReferralAskedBody> {
    response.setHeader('Cache-Control', 'no-store');
    const malformed = closedBody(request, requestBody, ['seenCheckAt']);
    if (malformed !== null) throw malformed;
    const result = await this.release.execute(context, {
      ...(requestBody as { readonly seenCheckAt?: unknown }),
      referralId: id,
    });
    return { id: this.settle('promotions.referral-release-route', context, result).referralId };
  }

  @Post(':id/refuse')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Refuse a held referral for good (admin)',
    description:
      'Needs promotions.referral.decide; refused in an acting-as session and to either of the two ' +
      'people. Nobody is rewarded. Works while promotions are off. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: RefuseReferralRequest })
  @ApiOkResponse({ type: ReferralAskedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(WRITE_DENIED)
  @ApiNotFoundResponse({ ...ERROR, description: 'promotions.not-found' })
  @ApiConflictResponse(DECIDED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async refuseHeld(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() requestBody: unknown,
  ): Promise<ReferralAskedBody> {
    response.setHeader('Cache-Control', 'no-store');
    const malformed = closedBody(request, requestBody, ['reason']);
    if (malformed !== null) throw malformed;
    const result = await this.refuse.execute(context, {
      ...(requestBody as { readonly reason?: unknown }),
      referralId: id,
    });
    return { id: this.settle('promotions.referral-refuse-route', context, result).referralId };
  }

  @Post(':id/reopen')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Open a refused referral again, once (admin)',
    description:
      'Needs promotions.referral.decide and a fresh two-step code for this referral ' +
      '(promotions.referral.reopen, subject = its id); refused in an acting-as session and to ' +
      'either of the two people. It waits for a person again, and the worker looks at it; one card ' +
      'for both is then a doubt a person may overrule. Pays nothing. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: ReopenReferralRequest })
  @ApiAcceptedResponse({ type: ReferralAskedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({
    ...ERROR,
    description: `${WRITE_DENIED.description}, or second-factor.required`,
  })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description:
      'promotions.referral-not-reopenable (not refused, no order, or opened again before) or ' +
      'promotions.own-account',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async reopenRefused(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() requestBody: unknown,
  ): Promise<ReferralAskedBody> {
    response.setHeader('Cache-Control', 'no-store');
    const malformed = closedBody(request, requestBody, ['reason', 'ticketRef']);
    if (malformed !== null) throw malformed;
    const result = await this.reopen.execute(context, {
      ...(requestBody as { readonly reason?: unknown; readonly ticketRef?: unknown }),
      referralId: id,
    });
    return { id: this.settle('promotions.referral-reopen-route', context, result).referralId };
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
