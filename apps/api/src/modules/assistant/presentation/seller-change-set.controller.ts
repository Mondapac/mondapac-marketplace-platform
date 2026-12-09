import {
  Body,
  Controller,
  Delete,
  Get,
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
  ApiServiceUnavailableResponse,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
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
import { ConfirmSellerBulkEdit } from '../application/use-cases/confirm-seller-bulk-edit.use-case';
import { DiscardSellerChangeSet } from '../application/use-cases/discard-seller-change-set.use-case';
import { ViewSellerChangeSet } from '../application/use-cases/view-seller-change-set.use-case';
import { closedBody, refusal } from './http-answers';
import { BulkEditCardBody, BulkEditConfirmRequest } from './seller-assistant.dto';
import { SellerChangeSetBody, SellerChangeSetDiscardedBody } from './seller-change-set.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const ID = { name: 'id', description: 'The change set id (128 random bits written as a UUID)' };

/**
 * A seller user's own change sets in the seller panel (seller assistant design sections 3 and 12,
 * build phase 1): read one to show its rows as unsaved suggestions, or discard it. Nothing here
 * saves a value: the seller's Save runs the normal routes of pricing, inventory and catalog. Seller
 * session of the request's Market; another user's set, a teammate's too, answers 404. Every
 * answer is `Cache-Control: no-store`; no body is logged.
 */
@ApiTags('assistant')
@RoutePopulation('seller')
@ReadsSession()
@Controller('assistant/own/seller-assistant/change-sets')
export class SellerChangeSetController {
  readonly #logger = new Logger('SellerChangeSetController');

  constructor(
    private readonly view: ViewSellerChangeSet,
    private readonly discardSet: DiscardSellerChangeSet,
    private readonly confirmBulk: ConfirmSellerBulkEdit,
  ) {}

  // Declared before `:id`, so "bulk-edits" is never read as a set id.
  @Post('bulk-edits')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Continue a large bulk edit the assistant asked about (seller)',
    description:
      'Needs assistant.seller-assistant.use and the right to the value (pricing.price.edit or ' +
      'inventory.stock.edit). No model: the body is the confirmation card the reply carried ' +
      '(conversationId, the Offers list search text and status, and the closed instruction), ' +
      "parsed again. The seller's own Offers that the search selects now (at most 2,000) become " +
      'a bulk-edit change set of suggestions; nothing is saved. Checked: no Login-as-Seller ' +
      "session, the Market's switch, the plan's bulk-edit feature, the open set limit, the " +
      "user's 10-minute rate (Market setting userMessagesPer10Minutes, its own counter). It is " +
      "not a message: the plan's monthly messages are not spent. offers is the count the card " +
      'showed; a search that selects more now is refused.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: BulkEditConfirmRequest })
  @ApiOkResponse({ type: BulkEditCardBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description:
      'access.denied, access.seller-not-approved, access.acting-as-refused, request.csrf, ' +
      'assistant.off, assistant.not-in-plan or assistant.feature-off',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'assistant.conversation-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'assistant.change-set-limit, or assistant.bulk-edit-offers-changed (the search selects ' +
      'more Offers now than the card showed: ask again)',
  })
  @ApiTooManyRequestsResponse({
    ...ERROR,
    description:
      "request.throttled (details.retryAfterSeconds): the user's 10-minute rate, the Market's " +
      'messages limit per user',
  })
  @ApiUnprocessableEntityResponse({
    ...ERROR,
    description:
      'assistant.bulk-edit-no-offers, assistant.bulk-edit-too-many-offers, ' +
      'assistant.bulk-edit-nothing-to-change, assistant.change-set-empty or ' +
      'assistant.change-set-too-large',
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'assistant.unavailable' })
  async confirm(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, [
      'conversationId',
      'text',
      'status',
      'change',
      'offers',
    ]);
    if (invalid !== null) throw invalid;
    const { conversationId, text, status, change, offers } = body as Record<string, unknown>;
    const result = await this.confirmBulk.execute(context, {
      conversationId,
      text,
      status,
      change,
      offers,
    });
    this.log(
      'assistant.confirm-seller-bulk-edit-route',
      context,
      result.ok ? 'prepared' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }

  @Get(':id')
  @ApiOperation({
    summary: 'One of my change sets, with the rows I may change now (seller)',
    description:
      'Needs assistant.seller-assistant.use. Checked on every read: no Login-as-Seller session, ' +
      "the Market's Seller assistant switch and the seller's plan. Rows whose key the user lost " +
      '(pricing.price.edit, inventory.stock.edit, catalog.own-product.edit) are left out. state is ' +
      'live, expired, discarded or used. Prices are minor units as a string with the currency.',
  })
  @ApiParam(ID)
  @ApiOkResponse({ type: SellerChangeSetBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description:
      'access.denied, access.seller-not-approved, access.acting-as-refused, assistant.off or ' +
      'assistant.not-in-plan',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'assistant.change-set-not-found' })
  async read(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, { id });
    this.log(
      'assistant.view-seller-change-set-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }

  @Delete(':id')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Discard one of my open change sets (seller)',
    description:
      'Needs assistant.seller-assistant.use. An expired, discarded or unknown set, or ' +
      "another user's, answers 404. Nothing else changes.",
  })
  @ApiHeader(CSRF)
  @ApiParam(ID)
  @ApiOkResponse({ type: SellerChangeSetDiscardedBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description:
      'access.denied, access.seller-not-approved, access.acting-as-refused or request.csrf',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'assistant.change-set-not-found' })
  async discard(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.discardSet.execute(context, { id });
    this.log(
      'assistant.discard-seller-change-set-route',
      context,
      result.ok ? 'discarded' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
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
