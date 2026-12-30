import { applyDecorators, Controller, Get, Logger, Param, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ViewCommissionInvoice } from '../application/use-cases/view-commission-invoice.use-case';
import { ViewOwnCommissionInvoice } from '../application/use-cases/view-own-commission-invoice.use-case';
import { commissionInvoiceBody, CommissionInvoiceBody } from './commission-invoice.dto';
import { refusal } from './http-answers';

const ERROR = { type: Object };

const invoiceRoute = (needs: string) =>
  applyDecorators(
    ApiOperation({
      summary: "The platform's tax invoice for the commission of a payout",
      description:
        `Needs ${needs}. Off by default: a payout has an invoice only while the Market issues them ` +
        'and its commission carries tax. It is issued within minutes of the payout and never changes; ' +
        'commission given back later is on the `notes`.',
    }),
    ApiParam({ name: 'payoutId', format: 'uuid' }),
    ApiOkResponse({ type: CommissionInvoiceBody }),
    ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' }),
    ApiUnauthorizedResponse({
      ...ERROR,
      description: 'access.unauthenticated or session.invalid',
    }),
    ApiForbiddenResponse({ ...ERROR, description: 'access.denied' }),
    ApiNotFoundResponse({
      ...ERROR,
      description:
        'commission-payouts.payout-not-found, or commission-payouts.commission-invoice-not-found ' +
        'for a payout without one',
    }),
  );

/** `no-store`: it names the seller. Logged with the outcome, never an id. */
async function read(
  view: Pick<ViewCommissionInvoice, 'execute'>,
  msg: string,
  context: CallContext,
  payoutId: string,
  response: Response,
  logger: Logger,
): Promise<CommissionInvoiceBody> {
  const result = await view.execute(context, { payoutId });
  response.setHeader('Cache-Control', 'no-store');
  logger.log({
    msg,
    outcome: result.ok ? 'read' : result.error.code,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  if (!result.ok) throw refusal(result.error, context, logger);
  return commissionInvoiceBody(result.value);
}

/** The commission invoice of any payout, for admins. */
@ApiTags('commission-payouts')
@RoutePopulation('admin')
@ReadsSession()
@Controller('commission-payouts/admin/payouts/:payoutId/invoice')
export class AdminCommissionInvoicesController {
  readonly #logger = new Logger('AdminCommissionInvoicesController');

  constructor(private readonly view: ViewCommissionInvoice) {}

  @Get()
  @invoiceRoute('commission-payouts.payout.view and commission-payouts.settlement.view')
  invoice(
    @Call() context: CallContext,
    @Param('payoutId') payoutId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const msg = 'commission-payouts.view-commission-invoice-route';
    return read(this.view, msg, context, payoutId, response, this.#logger);
  }
}

/** The same for one of the signed-in seller's payouts; another seller's answers like an unknown one. */
@ApiTags('commission-payouts')
@RoutePopulation('seller')
@ReadsSession()
@Controller('commission-payouts/seller/payouts/:payoutId/invoice')
export class SellerCommissionInvoicesController {
  readonly #logger = new Logger('SellerCommissionInvoicesController');

  constructor(private readonly view: ViewOwnCommissionInvoice) {}

  @Get()
  @invoiceRoute("commission-payouts.earnings.view; the seller's own payouts only")
  invoice(
    @Call() context: CallContext,
    @Param('payoutId') payoutId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const msg = 'commission-payouts.view-own-commission-invoice-route';
    return read(this.view, msg, context, payoutId, response, this.#logger);
  }
}
