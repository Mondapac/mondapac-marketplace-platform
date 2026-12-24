import { Body, Controller, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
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
import { ReadCourierInvoiceFile } from '../application/use-cases/read-courier-invoice-file.use-case';
import { CourierInvoiceFileBody, ReadCourierInvoiceFileRequest } from './courier-invoices.dto';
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

  constructor(private readonly readFile: ReadCourierInvoiceFile) {}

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
    response.setHeader('Cache-Control', 'no-store');
    const json = jsonOf(body);
    const invalid = closedBody(request, json, ['fleet', 'data', 'kindColumn']);
    if (invalid !== null) throw invalid;
    const result = await this.readFile.execute(context, json as Record<string, unknown>);
    this.#logger.log({
      msg: 'shipping.read-courier-invoice-file-route',
      outcome: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) {
      if (result.error.code === 'file.busy') {
        response.setHeader('Retry-After', String(result.error.retryAfterSeconds));
      }
      throw refusal(result.error, context, this.#logger);
    }
    return result.value as unknown as CourierInvoiceFileBody;
  }
}
