import { Body, Controller, Get, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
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
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ReadSellerPriceFile } from '../application/use-cases/read-seller-price-file.use-case';
import { ReadSellerPriceList } from '../application/use-cases/read-seller-price-list.use-case';
import { SendSellerMessage } from '../application/use-cases/send-seller-message.use-case';
import { ViewSellerToday } from '../application/use-cases/view-seller-today.use-case';
import { ViewSellerAssistant } from '../application/use-cases/view-seller-assistant.use-case';
import { closedBody, fail, refusal } from './http-answers';
import {
  PriceFileRequest,
  PriceFileResultBody,
  PriceListRequest,
  PriceListResultBody,
  SellerTodayBody,
  SellerAssistantBody,
  SellerAssistantReplyBody,
  SellerMessageRequest,
} from './seller-assistant.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };

/**
 * The seller assistant in the seller panel (seller assistant design, build phase 0): whether it is
 * offered to this seller user now, and one message. Seller session of the request's Market; the
 * seller and the Market come from the session, never from the body. Every answer is
 * `Cache-Control: no-store`; no body is logged.
 */
@ApiTags('assistant')
@RoutePopulation('seller')
@ReadsSession()
@Controller('assistant/own/seller-assistant')
export class SellerAssistantController {
  readonly #logger = new Logger('SellerAssistantController');

  constructor(
    private readonly view: ViewSellerAssistant,
    private readonly send: SendSellerMessage,
    private readonly priceList: ReadSellerPriceList,
    private readonly priceFile: ReadSellerPriceFile,
    private readonly today: ViewSellerToday,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Whether the seller panel offers the assistant now, and the month left (seller)',
    description:
      "Needs assistant.seller-assistant.use. state follows, in order: the Market's Seller " +
      "assistant switch, the seller's plan (assistant.seller), the gateway (the seller's own AI " +
      "switch, the capability switch, a model, the budget caps), today's spend cap and the " +
      "team's month. A Login-as-Seller session is always off. Never calls a model.",
  })
  @ApiOkResponse({ type: SellerAssistantBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or access.seller-not-approved' })
  async status(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, {});
    this.log(
      'assistant.view-seller-assistant-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }

  @Get('today')
  @ApiOperation({
    summary: 'The counts of the Today card (seller)',
    description:
      "Needs assistant.seller-assistant.use. Fixed counts read from the seller's own Offers and " +
      "stock by each module's own use case, so a part the seller has no right to is null. No " +
      "model is called and no message is counted. Checked: no Login-as-Seller session, the Market's " +
      "switch, the plan's today feature, 30 reads per 10 minutes.",
  })
  @ApiOkResponse({ type: SellerTodayBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description:
      'access.denied, access.seller-not-approved, access.acting-as-refused, assistant.off, ' +
      'assistant.not-in-plan or assistant.feature-off',
  })
  @ApiTooManyRequestsResponse({
    ...ERROR,
    description: 'request.throttled (details.retryAfterSeconds)',
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'assistant.unavailable' })
  async todayCounts(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.today.execute(context, {});
    this.log('assistant.view-seller-today-route', context, result.ok ? 'read' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }

  @Post('messages')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Send one message to the seller assistant (seller)',
    description:
      'Needs assistant.seller-assistant.use. conversationId is a UUID v7 the panel makes for a ' +
      "new conversation and reuses; another user's conversation (a teammate's too) answers 404. " +
      "Checked on every message: no Login-as-Seller session, the Market's switch, the plan, the " +
      "gateway, 10-minute rate per user, today's spend cap and the month's messages (counted " +
      'before the model is called). The answer is the checked sentences (plain text: no money, ' +
      'stock or certification claim, no link or markup) and fixed notice codes. The assistant ' +
      'changes nothing: it has no tool that writes.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: SellerMessageRequest })
  @ApiOkResponse({ type: SellerAssistantReplyBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description:
      'access.denied, access.seller-not-approved, access.acting-as-refused, request.csrf, ' +
      'assistant.off or assistant.not-in-plan',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'assistant.conversation-not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'assistant.conversation-full' })
  @ApiTooManyRequestsResponse({
    ...ERROR,
    description: 'request.throttled (details.retryAfterSeconds) or assistant.limit-reached',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'assistant.paused or assistant.unavailable',
  })
  async message(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['conversationId', 'text']);
    if (invalid !== null) throw invalid;
    const { conversationId, text } = body as { conversationId?: unknown; text?: unknown };
    const result = await this.send.execute(context, { conversationId, text });
    this.log(
      'assistant.send-seller-message-route',
      context,
      result.ok ? 'sent' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }

  @Post('price-lists')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Read a price list and match its rows to platform products (seller)',
    description:
      "Needs assistant.seller-assistant.use, and the seller's own search permission " +
      '(catalog.own-product.edit) for the matching. The body is a pasted table (source text, up ' +
      'to 500 rows) or the base64 of a CSV or XLSX file (source file, at most 5 MiB, at most the ' +
      "Market's and the plan's rows). Read with code, no model: columns are guessed from the " +
      'header (or given in mapping); the columns that are not needed (cost, supplier, contact) are ' +
      "dropped at once. Each row is matched in order by barcode, by the seller's own SKU, then by " +
      'name: only a barcode or SKU is "matched"; a name gives "likely" (one candidate) or ' +
      '"pick-one" (up to 3). Checked on every call: no Login-as-Seller session, the Market\'s ' +
      'switch, the plan and its price-list feature, the file allowance. Nothing is stored or ' +
      'changed. Prices must include GST (pricesIncludeTax true).',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: PriceListRequest })
  @ApiOkResponse({ type: PriceListResultBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description:
      'access.denied, access.seller-not-approved, access.acting-as-refused, request.csrf, ' +
      'assistant.off, assistant.not-in-plan or assistant.feature-off',
  })
  @ApiTooManyRequestsResponse({
    ...ERROR,
    description: 'request.throttled (details.retryAfterSeconds) or file.busy',
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'assistant.unavailable' })
  async readPriceList(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const json = jsonOf(body);
    const invalid = closedBody(request, json, [
      'source',
      'pricesIncludeTax',
      'text',
      'data',
      'mapping',
      'conversationId',
    ]);
    if (invalid !== null) throw invalid;
    const result = await this.priceList.execute(context, json as never);
    this.log(
      'assistant.read-seller-price-list-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) {
      if (result.error.code === 'price-list.file') throw fileRefusal(result.error.fileCode);
      throw refusal(result.error, context, this.#logger);
    }
    return result.value;
  }

  @Post('price-files')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Read a picture or PDF of a price list into a table to check (seller)',
    description:
      'Needs assistant.seller-assistant.use. The body is the base64 of a PNG, JPEG or WebP ' +
      'picture, or a PDF of at most 10 pages, at most 5 MiB; its type is found from its bytes. ' +
      'A model copies the table (capability assistant.seller-read-file, the plan features ' +
      'price-list and photo-pdf); nothing is matched, suggested or saved, and the file and the ' +
      'table are not stored. The seller checks and corrects the table, then sends it as pasted ' +
      'text to POST price-lists. Checked on every call: no Login-as-Seller session, the Market ' +
      "switch, the plan and its features, the file allowance, the gateway's switches and the " +
      "seller's daily spend.",
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: PriceFileRequest })
  @ApiOkResponse({ type: PriceFileResultBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description:
      'access.denied, access.seller-not-approved, access.acting-as-refused, request.csrf, ' +
      'assistant.off, assistant.not-in-plan or assistant.feature-off',
  })
  @ApiTooManyRequestsResponse({
    ...ERROR,
    description: 'request.throttled (details.retryAfterSeconds)',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'assistant.unavailable or assistant.paused',
  })
  async readPriceFile(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const json = jsonOf(body);
    const invalid = closedBody(request, json, ['data']);
    if (invalid !== null) throw invalid;
    const result = await this.priceFile.execute(context, json as never);
    this.log(
      'assistant.read-seller-price-file-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) {
      if (result.error.code === 'price-list.file') throw fileRefusal(result.error.fileCode);
      throw refusal(result.error, context, this.#logger);
    }
    return result.value;
  }

  private log(msg: string, context: CallContext, outcome: string): void {
    this.#logger.log({
      msg,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}

/** The upload arrives as bytes (its body parser takes the larger limit); anything else stays as it is. */
function jsonOf(body: unknown): unknown {
  if (!Buffer.isBuffer(body)) return body;
  try {
    return JSON.parse(body.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

const FILE_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'file.too-large': 413,
  'file.unpacked-too-large': 413,
  'file.unsupported-type': 415,
  'file.busy': 429,
});

/** A refused file as catalog's import answers it: its own code, 422 unless it is a size or type. */
function fileRefusal(code: string) {
  return fail(FILE_STATUS[code] ?? 422, /^file\.[a-z-]+$/.test(code) ? code : 'file.unreadable');
}
