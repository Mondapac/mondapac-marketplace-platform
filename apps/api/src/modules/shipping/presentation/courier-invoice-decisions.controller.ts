import {
  applyDecorators,
  Body,
  Controller,
  HttpCode,
  Logger,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { RequiresStepUp } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ConfirmCourierInvoice } from '../application/use-cases/confirm-courier-invoice.use-case';
import { DecideCourierInvoiceLines } from '../application/use-cases/decide-courier-invoice-lines.use-case';
import { EnterCourierInvoiceGst } from '../application/use-cases/enter-courier-invoice-gst.use-case';
import { VoidCourierInvoice } from '../application/use-cases/void-courier-invoice.use-case';
import {
  ConfirmCourierInvoiceRequest,
  CourierInvoiceStateBody,
  DecideCourierInvoiceLinesRequest,
  DecidedCourierInvoiceLinesBody,
  EnterCourierInvoiceGstRequest,
  VoidCourierInvoiceRequest,
} from './courier-invoice-decisions.dto';
import { closedBody, refusal } from './http-answers';

const ERROR = { type: Object };
const KEYS = 'Needs shipping.courier-invoice.view and shipping.courier-invoice.manage. ';

const Write = (request: new () => object, conflicts: string) =>
  applyDecorators(
    HttpCode(200),
    ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' }),
    ApiBody({ type: request }),
    ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' }),
    ApiUnauthorizedResponse({
      ...ERROR,
      description: 'access.unauthenticated or session.invalid',
    }),
    ApiNotFoundResponse({
      ...ERROR,
      description: 'shipping.courier-invoice-not-found or shipping.courier-invoice-line-not-found',
    }),
    ApiConflictResponse({ ...ERROR, description: conflicts }),
  );
const FORBIDDEN = { ...ERROR, description: 'access.denied or request.csrf' };
const STEP_UP_FORBIDDEN = {
  ...ERROR,
  description:
    'access.denied, request.csrf, second-factor.required or second-factor.enrolment-required ' +
    '(details.actionKey)',
};
const STEP_UP_UNAVAILABLE = { ...ERROR, description: 'access.unavailable' };

/**
 * Deciding on the lines of a courier's invoice, confirming and voiding it (delivery cost report,
 * phase 3). Thin adapter. Every answer is `no-store`; a log line holds ids, counts and the outcome,
 * never a reason, an amount or anything of a line.
 */
@ApiTags('shipping')
@RoutePopulation('admin')
@ReadsSession()
@Controller('shipping/admin/courier-invoices')
export class CourierInvoiceDecisionsController {
  readonly #logger = new Logger('CourierInvoiceDecisionsController');

  constructor(
    private readonly decideLines: DecideCourierInvoiceLines,
    private readonly confirmInvoice: ConfirmCourierInvoice,
    private readonly voidInvoice: VoidCourierInvoice,
    private readonly enterGst: EnterCourierInvoiceGst,
  ) {}

  @Post(':invoiceId/lines/decisions')
  @Write(
    DecideCourierInvoiceLinesRequest,
    'shipping.courier-invoice-confirmed, -not-confirmed or -voided',
  )
  @ApiOperation({
    summary: 'Decide on lines of a courier invoice, chosen or by filter',
    description:
      KEYS +
      'On an open invoice: accept, dispute, set-kind (an already billed line only) and undo. On a ' +
      'confirmed one: accept or close a disputed line. A line the action does not fit is left ' +
      'alone and counted in `skipped`. Audited, no step-up.',
  })
  @ApiOkResponse({ type: DecidedCourierInvoiceLinesBody })
  @ApiForbiddenResponse(FORBIDDEN)
  async decide(
    @Call() context: CallContext,
    @Param('invoiceId') invoiceId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<DecidedCourierInvoiceLinesBody> {
    const json = this.#body(request, response, body, ['action', 'kind', 'ids', 'filter']);
    const result = await this.decideLines.execute(context, { ...json, invoiceId });
    const value = this.#answer('shipping.decide-courier-invoice-lines-route', context, result);
    return { ...value, skipped: [...value.skipped] };
  }

  @Post(':invoiceId/confirm')
  @RequiresStepUp('shipping.courier-invoice.confirm')
  @Write(
    ConfirmCourierInvoiceRequest,
    'shipping.courier-invoice-undecided (details.undecidedCount), -total-mismatch, -charge-taken ' +
      '(details.rows, details.rowCount), -conflict, -confirmed or -voided',
  )
  @ApiOperation({
    summary: "Confirm a courier invoice: its charges become the deliveries' confirmed cost",
    description:
      KEYS +
      'Needs a fresh two-step code (`POST identity/admin/step-up/verify` for ' +
      'shipping.courier-invoice.confirm), spent only when the invoice is confirmed. Every line ' +
      'must be decided and the lines must sum to the typed total. No payment is made.',
  })
  @ApiOkResponse({ type: CourierInvoiceStateBody })
  @ApiForbiddenResponse(STEP_UP_FORBIDDEN)
  @ApiServiceUnavailableResponse(STEP_UP_UNAVAILABLE)
  async confirm(
    @Call() context: CallContext,
    @Param('invoiceId') invoiceId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<CourierInvoiceStateBody> {
    const json = this.#body(request, response, body, ['version']);
    const result = await this.confirmInvoice.execute(context, { ...json, invoiceId });
    return this.#answer('shipping.confirm-courier-invoice-route', context, result);
  }

  // No `@RequiresStepUp`: only a confirmed invoice asks for a code, and only the use case knows.
  @Post(':invoiceId/void')
  @Write(VoidCourierInvoiceRequest, 'shipping.courier-invoice-voided or -conflict')
  @ApiOperation({
    summary: 'Void a courier invoice; every row stays',
    description:
      KEYS +
      'Its costs go back to the estimate, and its number and charges are free again. A confirmed ' +
      'invoice needs a fresh two-step code (shipping.courier-invoice.void); an open one does not.',
  })
  @ApiOkResponse({ type: CourierInvoiceStateBody })
  @ApiForbiddenResponse(STEP_UP_FORBIDDEN)
  @ApiServiceUnavailableResponse(STEP_UP_UNAVAILABLE)
  async void(
    @Call() context: CallContext,
    @Param('invoiceId') invoiceId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<CourierInvoiceStateBody> {
    const json = this.#body(request, response, body, ['version', 'reason']);
    const result = await this.voidInvoice.execute(context, { ...json, invoiceId });
    return this.#answer('shipping.void-courier-invoice-route', context, result);
  }

  // No `@RequiresStepUp`: only a confirmed invoice asks for a code, bound to that invoice.
  @Post(':invoiceId/gst')
  @Write(EnterCourierInvoiceGstRequest, 'shipping.courier-invoice-gst-known, -voided or -conflict')
  @ApiOperation({
    summary: 'Enter the GST of a courier invoice from its paper',
    description:
      KEYS +
      'For an invoice with a line whose GST the file did not state; the lines stay unknown. It may ' +
      'be corrected the same way. A confirmed invoice needs a fresh two-step code ' +
      '(shipping.courier-invoice.enter-gst, subject `<invoice id>:<version>`); an open one does not.',
  })
  @ApiOkResponse({ type: CourierInvoiceStateBody })
  @ApiForbiddenResponse(STEP_UP_FORBIDDEN)
  @ApiServiceUnavailableResponse(STEP_UP_UNAVAILABLE)
  async gst(
    @Call() context: CallContext,
    @Param('invoiceId') invoiceId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<CourierInvoiceStateBody> {
    const json = this.#body(request, response, body, ['version', 'gstMinor', 'reason']);
    const result = await this.enterGst.execute(context, { ...json, invoiceId });
    return this.#answer('shipping.enter-courier-invoice-gst-route', context, result);
  }

  #body(
    request: Request,
    response: Response,
    body: unknown,
    allowed: readonly string[],
  ): Record<string, unknown> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, allowed);
    if (invalid !== null) throw invalid;
    return body as Record<string, unknown>;
  }

  #answer<T extends { readonly id: string }>(
    msg: string,
    context: CallContext,
    result: Result<T, { readonly code: string }>,
  ): T {
    this.#logger.log({
      msg,
      outcome: result.ok ? 'done' : result.error.code,
      ...(result.ok ? { invoiceId: result.value.id } : {}),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
