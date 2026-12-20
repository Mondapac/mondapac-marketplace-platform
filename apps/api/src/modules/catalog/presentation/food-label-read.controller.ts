import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  Logger,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiProperty,
  ApiBadRequestResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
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
import {
  OwnFoodLabelRead,
  type LabelReadResult,
} from '../application/use-cases/own-food-label-read.use-case';
import {
  OwnFoodLabelReadStatus,
  type LabelReadStatus,
} from '../application/use-cases/own-food-label-read-status.use-case';
import { NUTRITION_BASES } from '../domain/food-facts';
import { LABEL_INGREDIENTS_MAX_CHARS } from '../domain/food-label-read';
import { closedBody, refusalWith } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

/** The HTTP status of each refusal of the label reading's routes. */
export const FOOD_LABEL_READ_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'access.denied': 403,
  'access.acting-as-refused': 403,
  'food-label.read-off': 409,
  'food-label.paused': 409,
  'file.too-large': 413,
  'file.unsupported-type': 415,
  'file.too-many-pixels': 422,
  'file.too-small': 422,
  'file.unreadable': 422,
  'food-label.unreadable': 422,
  'food-label.nothing-read': 422,
  'food-label.limit-reached': 429,
  'request.throttled': 429,
  'file.busy': 503,
  'access.unavailable': 503,
  'food-label.failed': 503,
});

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';

/** The body arrives as bytes (the larger body parser); see the seller photo controller. */
function jsonOf(body: unknown): unknown {
  if (!Buffer.isBuffer(body)) return body;
  try {
    return JSON.parse(body.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

export class FoodLabelReadRequest {
  @ApiProperty({
    description:
      'The photo of the printed label as standard base64 text, at most 4 MiB once decoded: ' +
      'JPEG, PNG or WebP, at least 400 px on its longest side.',
  })
  data!: string;
}

export class FoodLabelNutritionBody {
  @ApiProperty({ type: Number, nullable: true, description: 'kJ' }) energy!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'g' }) protein!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'g' }) fatTotal!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'g' }) fatSaturated!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'g' }) carbohydrate!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'g' }) sugars!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'mg' }) sodium!: number | null;
}

export class FoodLabelReadBody {
  @ApiProperty({
    type: [String],
    description:
      "Allergen codes of the Market's list that the label names (food-contains), in the " +
      "Market's order. Never also in mayContain.",
  })
  contains!: string[];
  @ApiProperty({ type: [String], description: 'Allergen codes of a "may contain" line.' })
  mayContain!: string[];
  @ApiProperty({
    type: String,
    nullable: true,
    maxLength: LABEL_INGREDIENTS_MAX_CHARS,
    description: 'Plain text, as printed. Show and fill as text, never as markup.',
  })
  ingredients!: string | null;
  @ApiProperty({ enum: [...NUTRITION_BASES], nullable: true }) basis!: string | null;
  @ApiProperty({
    type: FoodLabelNutritionBody,
    description: 'Per 100 g or 100 mL (basis); every value null when basis is null.',
  })
  nutrition!: FoodLabelNutritionBody;
  @ApiProperty({ type: Number, nullable: true, description: 'g or mL, as the basis' })
  servingSize!: number | null;
  @ApiProperty() promptVersion!: string;
}

export class FoodLabelReadStatusBody {
  @ApiProperty({ description: 'False: hide "Read from label photo"; the seller enters by hand.' })
  available!: boolean;
  @ApiProperty({
    enum: ['off', 'paused'],
    nullable: true,
    description: 'off: the method, the AI or a switch is off; paused: an AI spend cap is full.',
  })
  reason!: string | null;
  @ApiProperty({ description: "The Market's IANA zone; the daily readings reset at its midnight." })
  resetZone!: string;
}

/**
 * The label photo reading of the seller's Food facts card (diet and allergen plan 8b, DA2 part 5;
 * ADR-0061). Seller session of the request's Market; `catalog.own-product.edit`; no AI in an
 * acting-as session. The POST body is read as bytes by the larger body parser (seller cookie and
 * CSRF header only) and its JSON parsed here, closed to `data`.
 */
@ApiTags('catalog')
@RoutePopulation('seller')
@ReadsSession()
@Controller('catalog/seller/food-facts/label-read')
export class FoodLabelReadController {
  readonly #logger = new Logger('FoodLabelReadController');

  constructor(
    private readonly status: OwnFoodLabelReadStatus,
    private readonly reader: OwnFoodLabelRead,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Whether "Read from label photo" is offered to this seller now',
    description:
      "Needs catalog.own-product.edit. True only when the Market's Read from label photo " +
      "method is on, the AI emergency stop is off, the capability's switch and the seller's own " +
      'AI switch are on, a model is set and no spend cap is full; false in an acting-as session.',
  })
  @ApiOkResponse({ type: FoodLabelReadStatusBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  async get(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LabelReadStatus> {
    const result = await this.status.execute(context, {});
    this.#logger.log({
      msg: 'catalog.own-food-label-read-status',
      outcome: result.ok
        ? result.value.available
          ? 'available'
          : 'unavailable'
        : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (result.ok) return result.value;
    throw refusalWith(FOOD_LABEL_READ_STATUS, result.error, response, context);
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Read a food label photo into a draft of the Food facts card (seller)',
    description:
      'Needs catalog.own-product.edit; refused in an acting-as session. The photo is decoded ' +
      'and written again as a JPEG without metadata, then sent once to the AI model with a fixed ' +
      "question and the Market's allergen codes; nothing of the seller, the product or a buyer " +
      'is sent. The answer is a draft to check: put each value into the form marked "Read from ' +
      'label", never saved until the seller saves the form (the usual checks apply). No diet ' +
      'and no "statement complete" is ever read. Nothing is stored or logged. ' +
      'food-label.read-off (409): enter by hand. food-label.paused (409): an AI spend cap is ' +
      'full. food-label.limit-reached (429, details.resetZone): readings are used up until ' +
      'midnight in that zone. food-label.unreadable or food-label.nothing-read (422): take a ' +
      'clearer photo of the label. food-label.failed (503): try again or enter by hand.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: FoodLabelReadRequest })
  @ApiOkResponse({ type: FoodLabelReadBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'request.csrf, access.denied or access.acting-as-refused',
  })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'food-label.read-off or food-label.paused',
  })
  @ApiPayloadTooLargeResponse({ type: ApiErrorBody, description: 'file.too-large' })
  @ApiUnsupportedMediaTypeResponse({
    type: ApiErrorBody,
    description: 'file.unsupported-type, or not application/json',
  })
  @ApiUnprocessableEntityResponse({
    type: ApiErrorBody,
    description:
      'file.too-many-pixels, file.too-small, file.unreadable, food-label.unreadable or ' +
      'food-label.nothing-read',
  })
  @ApiTooManyRequestsResponse({
    type: ApiErrorBody,
    description: 'food-label.limit-reached or request.throttled (Retry-After)',
  })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'file.busy, access.unavailable or food-label.failed',
  })
  async read(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<LabelReadResult> {
    response.setHeader('Cache-Control', 'no-store');
    const input = closedBody(request, jsonOf(body), ['data']);
    let outcome: LabelReadResult | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.reader.execute(context, { body: input });
      outcome = result.ok
        ? result.value
        : refusalWith(FOOD_LABEL_READ_STATUS, result.error, response, context);
    }
    const failed = outcome instanceof HttpException && outcome.getStatus() >= 500;
    this.#logger[failed ? 'warn' : 'log']({
      msg: 'catalog.own-food-label-read-route',
      outcome:
        outcome instanceof HttpException ? (outcome.getResponse() as { code: string }).code : 'ok',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }
}
