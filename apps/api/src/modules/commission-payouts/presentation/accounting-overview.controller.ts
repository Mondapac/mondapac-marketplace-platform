import { Controller, Get, Logger, Res } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ViewOpenDisputes } from '../application/use-cases/view-open-disputes.use-case';
import { ViewOwedToSellers } from '../application/use-cases/view-owed-to-sellers.use-case';
import {
  OpenDisputesBody,
  openDisputesBody,
  OwedToSellersBody,
  owedToSellersBody,
} from './accounting-overview.dto';
import { refusal } from './http-answers';

const ERROR = { type: Object };

/**
 * The totals only the accounting Overview shows (accounting PR 2.1); the rest of that page reads
 * routes that were there before. Read only, each with the key of the page its number belongs to.
 * `Cache-Control: no-store`.
 */
@ApiTags('commission-payouts')
@RoutePopulation('admin')
@ReadsSession()
@Controller('commission-payouts/admin')
export class AdminAccountingOverviewController {
  readonly #logger = new Logger('AdminAccountingOverviewController');

  constructor(
    private readonly owed: ViewOwedToSellers,
    private readonly disputes: ViewOpenDisputes,
  ) {}

  #answer<T>(
    name: string,
    context: CallContext,
    response: Response,
    result: Result<T, { readonly code: string }>,
  ): T {
    response.setHeader('Cache-Control', 'no-store');
    this.#logger.log({
      msg: `commission-payouts.${name}-route`,
      outcome: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }

  @Get('owed-to-sellers')
  @ApiOperation({
    summary: 'The money owed to sellers, and what the next payout run needs (admin)',
    description:
      'Needs commission-payouts.settlement.view; refused in a Login-as-Seller session. Worked out ' +
      'from the seller ledger, the payouts and the holds; one answer is shared for a minute. ' +
      'Each amount is counted in one part only, after what the seller owes the platform.',
  })
  @ApiOkResponse({ type: OwedToSellersBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'commission-payouts.unavailable' })
  async owedToSellers(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OwedToSellersBody> {
    const result = await this.owed.execute(context);
    return owedToSellersBody(this.#answer('view-owed-to-sellers', context, response, result));
  }

  @Get('open-disputes')
  @ApiOperation({
    summary: 'How many disputes are open and the money in them (admin)',
    description:
      'Needs commission-payouts.dispute.view. The disputes list views needs-response, ' +
      'decision-needed and under-review together.',
  })
  @ApiOkResponse({ type: OpenDisputesBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'commission-payouts.unavailable' })
  async openDisputes(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OpenDisputesBody> {
    const result = await this.disputes.execute(context);
    return openDisputesBody(this.#answer('view-open-disputes', context, response, result));
  }
}
