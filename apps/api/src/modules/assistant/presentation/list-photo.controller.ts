import { IMAGE_BUSY_RETRY_SECONDS } from '../../../platform/images/image-pipeline';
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
  ApiTooManyRequestsResponse,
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
import { clientAddressFrom } from '../../../platform/http/client-address';
import { clientOriginOf } from '../../../platform/rate-limit/client-origin';
import { ReadGuestListPhoto } from '../application/use-cases/read-guest-list-photo.use-case';
import { ReadListPhoto } from '../application/use-cases/read-list-photo.use-case';
import { ListPhotoRequest, ListPhotoResultBody, PREVIEW_HEADER } from './assistant.dto';
import { guestTokenOf } from './guest-cookie';
import { closedBody, fail, refusal } from './http-answers';

const ERROR = { type: Object };

const FILE_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'file.too-large': 413,
  'file.unsupported-type': 415,
  'file.busy': 429,
});

/** A refused photo: its own code, 422 unless it is a size, a type or a busy pipeline. */
function fileRefusal(code: string) {
  return fail(FILE_STATUS[code] ?? 422, /^file\.[a-z-]+$/.test(code) ? code : 'file.unreadable');
}

/** The wait a file refusal announces: only a busy image pipeline asks the buyer to try again soon. */
export const fileRetryAfter = (code: string): number | null =>
  code === 'file.busy' ? IMAGE_BUSY_RETRY_SECONDS : null;

/** The body as JSON: the large-body parser hands it over as bytes. */
function jsonOf(body: unknown): unknown {
  if (!Buffer.isBuffer(body)) return body;
  try {
    return JSON.parse(body.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * A buyer's photo of a shopping list (buyer assistant stage 3, ADR-0062): read by the model into
 * lines the buyer checks and corrects, then sends as an ordinary message to the conversation. A
 * thin adapter: the customer comes from the session and a guest from the assistant's own cookie,
 * never from the body. Nothing is stored; the answer is `no-store`.
 */
@ApiTags('assistant')
@RoutePopulation('customer')
@Controller('assistant/list-photos')
export class ListPhotoController {
  readonly #logger = new Logger('ListPhotoController');

  constructor(
    private readonly readAccount: ReadListPhoto,
    private readonly readGuest: ReadGuestListPhoto,
  ) {}

  @Post()
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: "Read a buyer's photo of a shopping list into lines to check",
    description:
      'The body is the base64 of a JPEG, PNG or WebP photo of at most 2 MiB (the widget shrinks ' +
      "the buyer's photo first; HEIC is converted by the browser); its type is found from its " +
      'bytes, and only its pixels, written again as a JPEG of at most 1568 px, reach the model ' +
      '(capability assistant.buyer-read-list). Nothing is planned, added or stored, and no ' +
      'conversation is touched; the buyer checks the lines and sends them as a message. Checked ' +
      'on every call: the Market switch and rollout, guests allowed, the switches "Basket ' +
      'proposals from a list" and "Read photo of a list", the photo limit of the hour (per ' +
      "account, or per origin and guest cookie), the chat's and the reader's gateway status.",
  })
  @ApiHeader({
    name: CSRF_HEADER,
    required: false,
    description: 'The CSRF token of the session; required for a signed-in customer',
  })
  @ApiHeader({
    name: PREVIEW_HEADER,
    required: false,
    description: 'An internal preview token; invalid counts as none',
  })
  @ApiBody({ type: ListPhotoRequest })
  @ApiOkResponse({ type: ListPhotoResultBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiForbiddenResponse({
    ...ERROR,
    description: 'assistant.off, assistant.sign-in-required, assistant.photo-off',
  })
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'file.too-large' })
  @ApiUnsupportedMediaTypeResponse({
    ...ERROR,
    description: 'file.unsupported-type, request.body-unsupported',
  })
  @ApiUnprocessableEntityResponse({
    ...ERROR,
    description:
      'file.unreadable, file.too-small, file.too-many-pixels, assistant.photo-unreadable, ' +
      'assistant.photo-empty',
  })
  @ApiTooManyRequestsResponse({
    ...ERROR,
    description: 'request.throttled (Retry-After), file.busy',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'assistant.paused, assistant.unavailable, access.unavailable',
  })
  async read(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const json = jsonOf(body);
    const closed = closedBody(request, json, ['data', 'visitor']);
    if (closed !== null) throw closed;
    const fields = json as { data?: unknown; visitor?: unknown };
    const preview = request.headers[PREVIEW_HEADER];
    const input = {
      data: fields.data,
      visitor: fields.visitor,
      preview: typeof preview === 'string' ? preview : undefined,
    };
    const result =
      context.actor.kind === 'authenticated'
        ? await this.readAccount.execute(context, input)
        : await this.readGuest.execute(context, {
            ...input,
            token: guestTokenOf(request.headers.cookie, context.market.marketId),
            origin: clientOriginOf(clientAddressFrom(request)),
          });
    if (!result.ok) {
      if (result.error.code === 'assistant.photo-file') {
        const wait = fileRetryAfter(result.error.fileCode);
        if (wait !== null) response.setHeader('Retry-After', String(wait));
        throw fileRefusal(result.error.fileCode);
      }
      if (result.error.code === 'request.throttled') {
        response.setHeader('Retry-After', String(result.error.retryAfterSeconds));
      }
      throw refusal(result.error, context, this.#logger);
    }
    return result.value;
  }
}
