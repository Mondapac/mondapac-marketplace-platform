import { Controller, Get, HttpException, Logger, Query, Res } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiBadRequestResponse,
  ApiOperation,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { ACCESS_DENIED_STATUS, type AccessDenied } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { MAX_RANGE_MONTHS, parsePeriodQuery } from '../../reporting';
import {
  ADMIN_KPI_SECTIONS,
  parseSectionsQuery,
  ViewAdminKpis,
} from '../application/use-cases/view-admin-kpis.use-case';
import { ViewAdminAhead } from '../application/use-cases/view-admin-ahead.use-case';
import { ViewAdminNow } from '../application/use-cases/view-admin-now.use-case';
import { ViewAdminWorkQueue } from '../application/use-cases/view-admin-work-queue.use-case';
import { AdminAheadBody, adminAheadBody } from './admin-ahead.dto';
import { AdminNowBody, adminNowBody } from './admin-now.dto';
import { AdminKpisBody, adminKpisBody, WorkQueueBody, workQueueBody } from './dashboard.dto';

const ERROR = { type: Object };

/** The HTTP error of a refusal: `{ statusCode, code }`. */
export function dashboardRefusal(error: AccessDenied): HttpException {
  const status = ACCESS_DENIED_STATUS[error.code];
  return new HttpException({ statusCode: status, code: error.code }, status);
}

/**
 * The admin dashboard's composed reads (dashboards upgrade, option B). `Cache-Control: no-store`:
 * the counts are kept only in the API process, under the viewer's permission set. Logs ids and
 * codes only.
 */
@ApiTags('dashboard')
@RoutePopulation('admin')
@ReadsSession()
@Controller('dashboard/admin')
export class AdminDashboardController {
  readonly #logger = new Logger('AdminDashboardController');

  constructor(
    private readonly workQueue: ViewAdminWorkQueue,
    private readonly kpis: ViewAdminKpis,
    private readonly ahead: ViewAdminAhead,
    private readonly now: ViewAdminNow,
  ) {}

  @Get('work-queue')
  @ApiOperation({
    summary: "The admin's work queue (counts of every queue the admin may see)",
    description:
      'No key of its own: each queue is asked only when the admin holds its keys, and its owner ' +
      'checks them again. Every queue is asked at once with a 1.5 s limit; one that fails or is ' +
      'late answers status error and the rest still answer. Counts are kept for 60 s per Market, ' +
      'tenant, panel and permission set, except the live queues (security alerts, disputes, ' +
      'uncertified listings). Only a platform admin acting as themselves; an acting-as session is ' +
      'access.denied.',
  })
  @ApiOkResponse({ type: WorkQueueBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async getWorkQueue(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<WorkQueueBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.workQueue.execute(context, {});
    this.#logger.log({
      msg: 'dashboard.admin-work-queue',
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw dashboardRefusal(result.error);
    return workQueueBody(result.value);
  }

  @Get('now')
  @ApiOperation({
    summary: 'Today so far, and the orders in progress now',
    description:
      'Three parts, each asked only when the admin holds its key, null otherwise: `todaySales` ' +
      '(goods sold today with GST, before refunds, the amount of the GMV card for today; key ' +
      '`commission-payouts.settlement.view`), `todayOrders` (seller orders paid today, and the ' +
      'orders that were a first-time buyer; key `ordering.order.view`) and `ordersInProgress` ' +
      '(orders at each open stage, each the number on that chip of the Orders list; key ' +
      "`ordering.order.view`). Today is the Market's day up to `until`, compared with the same " +
      'weekday last week up to the same local time; a change is `na` below 5 paid seller orders on ' +
      'either side. Not tied to the period of the KPIs. A part that fails or takes over 1.5 s is ' +
      '`status: error`, never 0. A part is kept for 60 s per Market and permission set. Only a ' +
      'platform admin acting as themselves; an acting-as session is access.denied.',
  })
  @ApiOkResponse({ type: AdminNowBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async getNow(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AdminNowBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.now.execute(context, {});
    this.#logger.log({
      msg: 'dashboard.admin-now',
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw dashboardRefusal(result.error);
    return adminNowBody(result.value);
  }

  @Get('ahead')
  @ApiOperation({
    summary: "The money going to sellers and what comes up in the Market's next 7 days",
    description:
      'Takes no period. `moneyToSellers`: the payouts on their way to the banks, the next payout ' +
      'run and what was paid in the last 7 days, totals in the Market currency (key ' +
      '`commission-payouts.payout.view`). `nextDays`: seven Market days, today included, from now ' +
      'on: planned campaigns that start or end and their scheduled emails and notifications (key ' +
      "`marketing.campaign.view`), the platform's own live promotions and coupons that start or " +
      'end (key `promotions.promotion.view`; never a code), and the seller certificates that end, ' +
      'one row a day with a count (key `certification.seller-certificate.view`); at most 7 rows, ' +
      'earliest first, and `more` for the rest. A section the admin holds no key for is null. One ' +
      'that fails or takes over 1.5 s is `status: error`; one failed owner of `nextDays` only sets ' +
      '`incomplete`. No person, seller or bank detail. Only a platform admin acting as themselves.',
  })
  @ApiOkResponse({ type: AdminAheadBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async getAhead(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AdminAheadBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.ahead.execute(context, {});
    this.#logger.log({
      msg: 'dashboard.admin-ahead',
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw dashboardRefusal(result.error);
    return adminAheadBody(result.value);
  }

  @Get('kpis')
  @ApiOperation({
    summary: "The admin's marketplace KPIs for a period, against the period before it",
    description:
      'Sections, each asked only when the admin holds its key: `operations` (orders, cancel ' +
      'rate, on-time shipping, refund count; key `ordering.order.view`), `ordersByStatus` (seller ' +
      'orders paid in the period by where they stand now, one bucket each, and the same-day ' +
      'share of them, `not-enough-data` below 5 paid; key ' +
      '`ordering.order.view`), `ordersByState` (the same paid seller orders, cancelled ones ' +
      'included, by delivery state: biggest eight, `other`, and `unknown` for orders with no ' +
      'state recorded; `not-enough-data` below 5 paid; key `ordering.order.view`), `shoppingFunnel` ' +
      '(signed-in customers with personalization on who viewed a product, then added to the ' +
      'cart, placed an order and paid, each within the step before: daily distinct counts ' +
      'summed over the period, from the nightly snapshot; `not-enough-data` below 20 viewers, a ' +
      'step under 5 is null; key `ordering.order.view`), `zeroResultSearches` (the top ten ' +
      'texts the storefront search found nothing for, each shown only on the days at least 10 ' +
      'distinct signed-in customers searched it, searches summed over those days; ' +
      '`not-enough-data` when none qualifies; never a person; key `catalog.product.view`), ' +
      '`abandonedCarts` (active carts with ' +
      'lines, not left by a paid order, untouched for 24 hours at the end of the latest ' +
      'snapshot day of the period, and their approximate value at the prices when added; ' +
      '`not-enough-data` below 5 carts; key `ordering.order.view`), `finance` (GMV with and without GST, refunded goods, net sales, ' +
      'average order, and `net`: Mondapac net revenue and take rate, null until a week of ' +
      'matching ledger, a partial total never carries an amount; key ' +
      '`commission-payouts.settlement.view`), `marketTarget` (the current calendar month, ' +
      'whatever the period: GMV with GST to date, the whole month before, the month-end ' +
      'forecast, an estimate, `not-enough-data` on the first three days, and the pace against ' +
      'the monthly revenue target; keys `commission-payouts.settlement.view` and ' +
      '`settings.monthly-revenue-target.view`), `discountCost` (the discounts of the orders paid ' +
      "in the period that still stand, with GST: Mondapac's and the sellers' shares, by kind, " +
      'as a share of GMV, against the period before, and what cancelled and refunded orders gave ' +
      'back since, with shop referral rewards and store credit given for points; `not-enough-data` ' +
      'below 5 discounted orders, without any below 5 orders with such a reward, and without those below 5 credits; keys `commission-payouts.settlement.view` and ' +
      '`promotions.promotion.manage`), `newBuyers` (the buyers whose first order was paid in the ' +
      'period, first against repeat seller orders, how many of an earlier group bought again ' +
      'within 30 days, and what the first-order discount cost per new buyer; the same keys), ' +
      '`runningDiscounts` (how many discounts run now, and the five that sold the most in the ' +
      'period, with who pays, their budget and end; the same keys), `coupons` (how codes and ' +
      'coupons did in the period: uses, cost, ended unused, apologies, and what is ready now; the ' +
      'same keys, the apologies also `promotions.promotion.view`), `campaignLinkSales` (the orders ' +
      "paid in the period that a campaign link, a partner's code or a friend's invite brought, each " +
      'once, with their sales as a share of GMV; `not-enough-data` below 5 orders; the same keys and ' +
      "`marketing.campaign.view`), `friendReferrals` (friends who joined by a buyer's invite in " +
      'the period, their first orders, the rewards given, and those held now; the same two keys and ' +
      '`promotions.referral.view`), `shopReferrals` (shops that shops brought: joined, goal reached, ' +
      'commission not taken, held now; the same two keys and `marketing.seller-referral.view`), ' +
      '`pointsProgram` (read only by name: points given and used in the period, and now what is owed ' +
      'to buyers, waits and ends soon, with the members by plan; `not-enough-data` below 5 members; ' +
      'the same two keys and `loyalty.program.view`), ' +
      '`deliveryCosts` (what the courier deliveries of the orders ' +
      'paid in the period brought in and cost, with GST, against the period before, the ' +
      'deliveries not in it yet, and the open ones over the courier cost cap; key ' +
      '`reporting.delivery-report.view`, which the Viewer role does not hold), `netRevenue` (read only by name: Mondapac net revenue of ' +
      'the orders paid in the period, before GST on its own fees and costs, with its seven parts, ' +
      'the take rate, and the orders left out by reason; `withheld`, without an amount, until the ' +
      'histories are loaded and the ledger is ready, or below 80% of the orders or their GMV; keys ' +
      '`commission-payouts.settlement.view`, `reporting.delivery-report.view` and ' +
      '`promotions.promotion.manage` together), `commission` (read only by name: the commission ' +
      'alone; key `commission-payouts.settlement.view`), `sellerSignUps` (read only by name: how far ' +
      'the sellers got who signed up with an emailed code in the period, as they stand now, updated ' +
      'hourly, with the median time between the stages; keys `sellers.seller.view` and ' +
      '`identity.seller-access.view`), and `health` (live listings and out of stock, ' +
      'certificates expiring in 30 Market days, payout holds, dispute rate; each under its ' +
      "owner's key). A section the admin holds no key for is null. One that fails or takes over " +
      '1.5 s is `status: error` and the others still answer. Days are ' +
      "the Market's days, never UTC. Only a platform admin acting as themselves. A custom range " +
      '(`from` and `to`, Market days, both included) is at most 13 calendar months and ends by ' +
      "the Market's today; it is compared with as many days just before it. " +
      'With `sections`, only the named ones are read and the others are null; left out, all of ' +
      'them answer but `netRevenue`, `commission`, `sellerSignUps` and `highlights` (one figure of each Analytics page and the one before it, ' +
      "under the keys of that figure's card), which are read only by name. " +
      'An unknown, repeated or empty name is validation.failed.',
  })
  @ApiQuery({ name: 'period', required: false, enum: ['today', '7d', '30d', 'month', 'custom'] })
  @ApiQuery({
    name: 'from',
    required: false,
    description: `First Market day (YYYY-MM-DD) of a custom range; with \`to\`, at most ${MAX_RANGE_MONTHS} months.`,
  })
  @ApiQuery({
    name: 'to',
    required: false,
    description: "Last Market day (YYYY-MM-DD) of a custom range, not after the Market's today.",
  })
  @ApiQuery({
    name: 'sections',
    required: false,
    style: 'form',
    explode: false,
    isArray: true,
    enum: ADMIN_KPI_SECTIONS,
    description:
      'Comma list of the sections to read, each at most once. Names of the numbers of `health`: ' +
      '`uncertified-listings`, `sellers-at-risk`, `listings`, `certificates-expiring`, ' +
      '`payouts-on-hold`, `dispute-rate`; of `highlights`: the `highlight-` names. A section without its key stays null when asked by name.',
  })
  @ApiOkResponse({ type: AdminKpisBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async getKpis(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AdminKpisBody> {
    response.setHeader('Cache-Control', 'no-store');
    const { period, from, to, sections, ...rest } = query;
    const parsed = parsePeriodQuery({ period, from, to }, '7d');
    const asked = parseSectionsQuery(sections);
    if (!parsed.ok || !asked.ok || Object.keys(rest).length > 0) {
      const fields = [
        ...(parsed.ok ? [] : parsed.error),
        ...(asked.ok ? [] : [asked.error]),
        ...Object.keys(rest)
          .sort()
          .slice(0, 10)
          .map((key) => ({ path: key.slice(0, 64), code: 'unknown-field' })),
      ];
      throw new HttpException(
        { statusCode: 400, code: 'validation.failed', details: { fields } },
        400,
      );
    }
    const result = await this.kpis.execute(context, {
      period: parsed.value,
      sections: asked.value,
    });
    this.#logger.log({
      msg: 'dashboard.admin-kpis',
      outcome: result.ok ? 'ok' : result.error.code,
      period: typeof parsed.value === 'string' ? parsed.value : 'custom',
      sections: asked.value === null ? 'all' : [...asked.value].join(','),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) {
      if (result.error.code === 'validation.failed') {
        throw new HttpException(
          { statusCode: 400, code: 'validation.failed', details: { fields: result.error.fields } },
          400,
        );
      }
      throw dashboardRefusal(result.error);
    }
    return adminKpisBody(result.value);
  }
}
