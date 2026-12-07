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
import { SendSellerMessage } from '../application/use-cases/send-seller-message.use-case';
import { ViewSellerAssistant } from '../application/use-cases/view-seller-assistant.use-case';
import { closedBody, refusal } from './http-answers';
import {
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

  private log(msg: string, context: CallContext, outcome: string): void {
    this.#logger.log({
      msg,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
