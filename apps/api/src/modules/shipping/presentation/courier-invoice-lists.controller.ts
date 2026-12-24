import { applyDecorators, Controller, Get, Logger, Param, Query, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiQuery,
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
import { EXPORT_FORMATS, writeChunks, type ExportFile } from '../../../platform/list-export';
import { LIST_PAGING_MODES } from '../../../platform/list-query';
import {
  ExportCourierInvoiceLines,
  INVOICE_LINE_EXPORT_COLUMNS,
} from '../application/use-cases/export-courier-invoice-lines.use-case';
import {
  ExportCourierInvoices,
  INVOICE_EXPORT_COLUMNS,
} from '../application/use-cases/export-courier-invoices.use-case';
import { ListCourierInvoiceLines } from '../application/use-cases/list-courier-invoice-lines.use-case';
import { ListCourierInvoices } from '../application/use-cases/list-courier-invoices.use-case';
import { ViewCourierInvoice } from '../application/use-cases/view-courier-invoice.use-case';
import { COURIER_CHARGE_KINDS } from '../domain/courier-invoice';
import {
  INVOICE_DIFFERENCES,
  INVOICE_LINE_DECISIONS,
  INVOICE_LINE_SORTS,
  INVOICE_LINE_VIEWS,
  INVOICE_SORTS,
  INVOICE_VIEWS,
} from '../domain/courier-invoice-list';
import {
  CourierInvoiceDetailBody,
  CourierInvoiceLineListBody,
  CourierInvoiceListBody,
  detailBody,
  invoiceBody,
  lineBody,
} from './courier-invoice-lists.dto';
import { refusal } from './http-answers';

type RawQuery = Readonly<Record<string, unknown>>;

/** `page` and `pageSize` arrive as text; anything but a whole number stays text and is refused. */
function numbered(query: RawQuery): RawQuery {
  const out: Record<string, unknown> = { ...query };
  for (const key of ['page', 'pageSize']) {
    const value = out[key];
    if (typeof value === 'string' && /^\d{1,5}$/.test(value)) out[key] = Number(value);
  }
  return out;
}

const ERROR = { type: Object };
const optional = (name: string, more: object = {}) => ApiQuery({ name, required: false, ...more });

const InvoiceSelector = () =>
  applyDecorators(
    optional('view', { enum: INVOICE_VIEWS }),
    optional('q', { description: 'Part of the invoice number or of the courier name' }),
    optional('fleet', { description: 'A fleet code' }),
    optional('issuedFrom', { description: 'YYYY-MM-DD, included' }),
    optional('issuedTo', { description: 'YYYY-MM-DD, included' }),
    optional('difference', { enum: INVOICE_DIFFERENCES }),
    optional('sort', { enum: INVOICE_SORTS }),
    optional('direction', { enum: ['asc', 'desc'] }),
  );
const LineSelector = () =>
  applyDecorators(
    optional('view', { enum: INVOICE_LINE_VIEWS }),
    optional('q', { description: 'Part of the courier, file or platform reference' }),
    optional('kind', { enum: COURIER_CHARGE_KINDS }),
    optional('decision', { enum: INVOICE_LINE_DECISIONS }),
    optional('sort', { enum: INVOICE_LINE_SORTS }),
    optional('direction', { enum: ['asc', 'desc'] }),
  );
const Paging = () =>
  applyDecorators(
    optional('page', { type: Number }),
    optional('pageSize', { type: Number, description: '1 to 100, default 25' }),
    optional('paging', { enum: LIST_PAGING_MODES }),
  );
const Refusals = () =>
  applyDecorators(
    ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' }),
    ApiUnauthorizedResponse({
      ...ERROR,
      description: 'access.unauthenticated or session.invalid',
    }),
    ApiForbiddenResponse({ ...ERROR, description: 'access.denied' }),
    ApiNotFoundResponse({ ...ERROR, description: 'shipping.courier-invoice-not-found' }),
  );
const Export = (columns: readonly string[]) =>
  applyDecorators(
    optional('format', { enum: EXPORT_FORMATS }),
    optional('columns', { description: `Optional columns: ${columns.join(', ')}` }),
    optional('ids', { description: 'At most 200 chosen rows, instead of the filter' }),
    ApiOkResponse({ description: 'A CSV or XLSX attachment' }),
    ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large (details.max, total)' }),
  );

/**
 * The courier invoice lists and their exports (delivery cost report, phase 3): the Invoices tab and
 * the check page. Reads only, behind `shipping.courier-invoice.view`. Every answer is `no-store`,
 * and a log line holds the outcome only.
 */
@ApiTags('shipping')
@RoutePopulation('admin')
@ReadsSession()
@Controller('shipping/admin/courier-invoices')
export class CourierInvoiceListsController {
  readonly #logger = new Logger('CourierInvoiceListsController');

  constructor(
    private readonly listInvoices: ListCourierInvoices,
    private readonly exportInvoices: ExportCourierInvoices,
    private readonly viewInvoice: ViewCourierInvoice,
    private readonly listLines: ListCourierInvoiceLines,
    private readonly exportLines: ExportCourierInvoiceLines,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List the courier invoices of the Market' })
  @InvoiceSelector()
  @Paging()
  @ApiOkResponse({ type: CourierInvoiceListBody })
  @Refusals()
  async invoices(
    @Call() context: CallContext,
    @Query() query: RawQuery,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CourierInvoiceListBody> {
    const page = this.#answer(
      await this.listInvoices.execute(context, numbered(query)),
      context,
      response,
    );
    return { ...page, items: page.items.map(invoiceBody) };
  }

  // Before `:invoiceId`, so `export` is never read as an id.
  @Get('export')
  @ApiOperation({ summary: 'Export the courier invoices of the list as a file' })
  @InvoiceSelector()
  @Export(INVOICE_EXPORT_COLUMNS)
  @Refusals()
  async invoicesFile(
    @Call() context: CallContext,
    @Query() query: RawQuery,
    @Res() response: Response,
  ): Promise<void> {
    await this.#send(await this.exportInvoices.execute(context, { ...query }), context, response);
  }

  @Get(':invoiceId')
  @ApiOperation({ summary: 'Read the header of one courier invoice' })
  @ApiOkResponse({ type: CourierInvoiceDetailBody })
  @Refusals()
  async invoice(
    @Call() context: CallContext,
    @Param('invoiceId') invoiceId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CourierInvoiceDetailBody> {
    const result = await this.viewInvoice.execute(context, invoiceId);
    return detailBody(this.#answer(result, context, response));
  }

  @Get(':invoiceId/lines')
  @ApiOperation({ summary: 'List the lines of one courier invoice (default: the problems)' })
  @LineSelector()
  @Paging()
  @ApiOkResponse({ type: CourierInvoiceLineListBody })
  @Refusals()
  async lines(
    @Call() context: CallContext,
    @Param('invoiceId') invoiceId: string,
    @Query() query: RawQuery,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CourierInvoiceLineListBody> {
    const result = await this.listLines.execute(context, { invoiceId, query: numbered(query) });
    const page = this.#answer(result, context, response);
    return { ...page, items: page.items.map(lineBody) };
  }

  @Get(':invoiceId/lines/export')
  @ApiOperation({ summary: 'Export the lines of one courier invoice as a file' })
  @LineSelector()
  @Export(INVOICE_LINE_EXPORT_COLUMNS)
  @Refusals()
  async linesFile(
    @Call() context: CallContext,
    @Param('invoiceId') invoiceId: string,
    @Query() query: RawQuery,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.exportLines.execute(context, { invoiceId, query: { ...query } });
    await this.#send(result, context, response);
  }

  #answer<T>(result: Answer<T>, context: CallContext, response: Response): T {
    response.setHeader('Cache-Control', 'no-store');
    if (!result.ok) throw refusal({ ...result.error }, context, this.#logger);
    return result.value;
  }

  async #send(result: Answer<ExportFile>, context: CallContext, response: Response) {
    const { filename, contentType, chunks } = this.#answer(result, context, response);
    response.status(200);
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await writeChunks(response, chunks);
    } catch {
      // The status line is gone: end the connection, so the client sees a failed download.
      this.#logger.warn({
        msg: 'shipping.courier-invoice-export',
        code: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
    }
  }
}

type Answer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: { readonly code: string } };
