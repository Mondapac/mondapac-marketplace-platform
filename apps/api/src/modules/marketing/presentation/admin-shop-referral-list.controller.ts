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
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { CountShopReferrals } from '../application/use-cases/count-shop-referrals.use-case';
import { ExportShopReferrals } from '../application/use-cases/export-shop-referrals.use-case';
import {
  ListShopReferrals,
  SHOP_REFERRAL_EXPORT_COLUMNS,
  SHOP_REFERRAL_SORTS,
  SHOP_REFERRAL_VIEWS,
} from '../application/use-cases/list-shop-referrals.use-case';
import { REFERRAL_HOLD_REASONS, REFERRAL_REJECT_REASONS } from '../domain/seller-referral';
import { DOCS, noStore, sendFile, settle } from './http-answers';
import {
  ShopReferralCountsBody,
  ShopReferralPageBody,
  shopReferralPageBody,
} from './shop-referral-list.dto';

const Q = {
  name: 'q',
  required: false,
  description:
    'Part of the public store name of either shop (2 to 80 characters), or the id of a referral ' +
    'or a shop. A shop that is not approved yet has no public name.',
};
const REASON = {
  name: 'reason',
  required: false,
  description: `Why it is held. Comma-separated: ${REFERRAL_HOLD_REASONS.join(', ')}.`,
};
const REFUSAL = {
  name: 'refusal',
  required: false,
  description: `Why it was closed. Comma-separated: ${REFERRAL_REJECT_REASONS.join(', ')}.`,
};
const SHOP = { name: 'shop', required: false, description: 'The id of the new or inviting shop.' };
const VIEW = { name: 'view', required: false, enum: [...SHOP_REFERRAL_VIEWS] };
const SORT = {
  name: 'sort',
  required: false,
  enum: [...SHOP_REFERRAL_SORTS],
  description: 'Default joined, the newest first; `reached` starts with the longest wait.',
};
const DIRECTION = { name: 'direction', required: false, enum: ['asc', 'desc'] };

/** The admin super list of shop referrals (marketing plan PR 3.7): the page, the tab counts and the file. */
@ApiTags('marketing')
@RoutePopulation('admin')
@ReadsSession()
@Controller('marketing/admin/seller-referral-list')
export class AdminShopReferralListController {
  readonly #logger = new Logger('AdminShopReferralListController');

  constructor(
    private readonly list: ListShopReferrals,
    private readonly count: CountShopReferrals,
    private readonly exportList: ExportShopReferrals,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The super list of shop referrals (admin)',
    description:
      'Needs marketing.seller-referral.view. Tabs, search, filters, sort and page numbers or Previous ' +
      'and Next.',
  })
  @ApiQuery(VIEW)
  @ApiQuery(Q)
  @ApiQuery(REASON)
  @ApiQuery(REFUSAL)
  @ApiQuery(SHOP)
  @ApiQuery(SORT)
  @ApiQuery(DIRECTION)
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100; default 25.' })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiOkResponse({ type: ShopReferralPageBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async index(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ShopReferralPageBody> {
    noStore(response);
    const result = await this.list.execute(context, { query: request.query });
    return shopReferralPageBody(
      settle(this.#logger, 'marketing.shop-referral-list-route', context, result),
    );
  }

  @Get('counts')
  @ApiOperation({
    summary: 'How many shop referrals each tab of the list holds (admin)',
    description:
      'Needs marketing.seller-referral.view. Under the same search and filters as the list.',
  })
  @ApiQuery(Q)
  @ApiQuery(REASON)
  @ApiQuery(REFUSAL)
  @ApiQuery(SHOP)
  @ApiOkResponse({ type: ShopReferralCountsBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async counts(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ShopReferralCountsBody> {
    noStore(response);
    const result = await this.count.execute(context, { query: request.query });
    return settle(this.#logger, 'marketing.shop-referral-counts-route', context, result);
  }

  @Get('export')
  @ApiOperation({
    summary: 'The shop referrals as a CSV or XLSX file (admin)',
    description:
      'Needs marketing.seller-referral.view. The id and the new shop are always there; `columns` adds ' +
      `${SHOP_REFERRAL_EXPORT_COLUMNS.join(', ')} (comma-separated). The rows are \`ids\` (at most 200; ` +
      'one that is not a referral of the Market refuses the whole file as not found) or the tab, ' +
      'filters and sort of the list, at most 10,000. A name of more than 200 shops is refused. A CSV cell that starts like a formula is ' +
      'guarded.',
  })
  @ApiQuery({ name: 'format', required: false, enum: ['csv', 'xlsx'] })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiQuery(VIEW)
  @ApiQuery(Q)
  @ApiQuery(REASON)
  @ApiQuery(REFUSAL)
  @ApiQuery(SHOP)
  @ApiQuery(SORT)
  @ApiQuery(DIRECTION)
  @ApiProduces('text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @ApiOkResponse({ description: 'shop-referrals-<date>.csv or .xlsx, as an attachment' })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiPayloadTooLargeResponse({
    type: Object,
    description: 'batch.too-large (details.max, total)',
  })
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async download(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    noStore(response);
    const result = await this.exportList.execute(context, { query: request.query });
    const file = settle(this.#logger, 'marketing.shop-referral-export-route', context, result);
    await sendFile(this.#logger, 'marketing.shop-referral-export-route', context, response, file);
  }
}
