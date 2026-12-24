import { Body, Controller, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { AddCourierInvoice } from '../application/use-cases/add-courier-invoice.use-case';
import { ReadCourierInvoiceFile } from '../application/use-cases/read-courier-invoice-file.use-case';
import {
  AddCourierInvoiceRequest,
  AddedCourierInvoiceBody,
  CourierInvoiceFileBody,
  ReadCourierInvoiceFileRequest,
} from './courier-invoices.dto';
import { closedBody, refusal } from './http-answers';

/** The upload arrives as bytes (its body parser takes the larger limit); the JSON is read here. */
function jsonOf(body: unknown): unknown {
  if (!Buffer.isBuffer(body)) return body;
  try {
    return JSON.parse(body.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };

/**
 * The invoices fleets send the platform (delivery cost report, phase 3). Thin adapter: every use
 * case works behind the `shipping.courier-invoice.*` keys. Every answer is `no-store`, and a log
 * line holds ids and the outcome only, never anything of the file.
 */
@ApiTags('shipping')
@RoutePopulation('admin')
@ReadsSession()
@Controller('shipping/admin/courier-invoices')
export class CourierInvoicesController {
  readonly #logger = new Logger('CourierInvoicesController');

  constructor(
    private readonly readFile: ReadCourierInvoiceFile,
    private readonly addInvoice: AddCourierInvoice,
  ) {}

  @Post()
  @ApiOperation({
    summary: 'Add a courier invoice: read its file, check every line, store it open',
    description:
      'Needs shipping.courier-invoice.view and shipping.courier-invoice.manage. The file is sent ' +
      'again with the mapping (it is never stored) and the mapping is remembered. Every line is ' +
      'matched to a booking of this fleet and gets a result: matched, price-different, ' +
      'extra-charge, not-found or already-billed. No payment is made. A row that cannot be read ' +
      'refuses the file with its number and a code.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: AddCourierInvoiceRequest })
  @ApiCreatedResponse({ type: AddedCourierInvoiceBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({ ...ERROR, description: 'shipping.courier-invoice-number-taken' })
  @ApiPayloadTooLargeResponse({
    ...ERROR,
    description: 'file.too-large or file.unpacked-too-large (details.maxBytes)',
  })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'file.unsupported-type' })
  @ApiUnprocessableEntityResponse({
    ...ERROR,
    description:
      'shipping.courier-invoice-rows-invalid (details.rows, details.rowCount), ' +
      'shipping.courier-invoice-no-lines, shipping.courier-invoice-header-missing or file.*',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'file.busy (Retry-After) or shipping.unavailable (the orders could not be read)',
  })
  async add(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<AddedCourierInvoiceBody> {
    const json = this.#jsonBody(request, response, body, [
      'fleet',
      'number',
      'issuedOn',
      'totalMinor',
      'data',
      'mapping',
    ]);
    const result = await this.addInvoice.execute(context, json);
    this.#logger.log({
      msg: 'shipping.add-courier-invoice-route',
      outcome: result.ok ? 'added' : result.error.code,
      ...(result.ok ? { invoiceId: result.value.id } : {}),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw this.#refused(result.error, context, response);
    return result.value as unknown as AddedCourierInvoiceBody;
  }

  @Post('file-columns')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Read the columns of a courier invoice file, to map them (nothing is stored)',
    description:
      'Needs shipping.courier-invoice.view and shipping.courier-invoice.manage. `data` is a CSV or ' +
      'XLSX file as base64 (at most 5 MiB, 5,000 rows, 64 columns; the type is read from the ' +
      'content). Answers the column names, a masked look at each column (only an amount is shown ' +
      'as it is), the mapping remembered for a file of this fleet with the same header row, and ' +
      'the words of the kind column (`kindColumn`, or the remembered one).',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ReadCourierInvoiceFileRequest })
  @ApiOkResponse({ type: CourierInvoiceFileBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiPayloadTooLargeResponse({
    ...ERROR,
    description: 'file.too-large or file.unpacked-too-large (details.maxBytes)',
  })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'file.unsupported-type' })
  @ApiUnprocessableEntityResponse({
    ...ERROR,
    description:
      'file.* (unreadable, formula-cell, too-many-rows, no-rows…), ' +
      'shipping.courier-invoice-header-missing or ' +
      'shipping.courier-invoice-kind-column-unsuitable',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'file.busy (Retry-After; another XLSX is being read) or shipping.unavailable',
  })
  async fileColumns(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<CourierInvoiceFileBody> {
    const json = this.#jsonBody(request, response, body, ['fleet', 'data', 'kindColumn']);
    const result = await this.readFile.execute(context, json);
    this.#logger.log({
      msg: 'shipping.read-courier-invoice-file-route',
      outcome: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw this.#refused(result.error, context, response);
    return result.value as unknown as CourierInvoiceFileBody;
  }

  #jsonBody(
    request: Request,
    response: Response,
    body: unknown,
    allowed: readonly string[],
  ): Record<string, unknown> {
    response.setHeader('Cache-Control', 'no-store');
    const json = jsonOf(body);
    const invalid = closedBody(request, json, allowed);
    if (invalid !== null) throw invalid;
    return json as Record<string, unknown>;
  }

  #refused(
    error: { readonly code: string } & Record<string, unknown>,
    context: CallContext,
    response: Response,
  ) {
    if (error.code === 'file.busy') {
      response.setHeader('Retry-After', String(error.retryAfterSeconds));
    }
    return refusal(error, context, this.#logger);
  }
}
