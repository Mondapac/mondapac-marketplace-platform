import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpException,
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
  ApiParam,
  ApiProperty,
  ApiPropertyOptional,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { RequiresStepUp } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { SellerCategoryExceptionAdd } from '../application/use-cases/seller-category-exception-add.use-case';
import { SellerCategoryExceptionList } from '../application/use-cases/seller-category-exception-list.use-case';
import { SellerCategoryExceptionRemove } from '../application/use-cases/seller-category-exception-remove.use-case';
import { closedBody, refusalWith, type Refusal } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

/**
 * The HTTP status of each refusal of the seller category exception routes. A malformed request is
 * 400; an unknown seller or exception is 404; the cap and a concurrent add are 409; a missing
 * dependency is 503.
 */
export const SELLER_CATEGORY_EXCEPTION_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'seller.not-found': 404,
  'category-exception.not-found': 404,
  'category-exception.limit': 409,
  'category-exception.exists': 409,
  'access.unavailable': 503,
});

const refusal = (error: Refusal, response: Response, context?: CallContext): HttpException =>
  refusalWith(
    SELLER_CATEGORY_EXCEPTION_STATUS,
    error,
    response,
    context,
    'catalog.seller-category-exception-unmapped-refusal',
  );

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';
const SELLER_PARAM = { name: 'sellerId', description: 'The seller. A UUID v7.' };
const STEP_UP = 'catalog.seller-category-exception.change';

export class SellerCategoryExceptionAddRequest {
  @ApiProperty({
    type: [String],
    minItems: 1,
    maxItems: 10,
    description: 'Live categories on level 1 or 2 of the tree (UUIDs), distinct.',
  })
  categoryIds!: string[];

  @ApiProperty({
    minLength: 1,
    maxLength: 300,
    description: 'Why the seller may sell here. One line; must not contain personal data.',
  })
  reason!: string;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description:
      'ISO 8601 instant with an offset: when the exception stops counting. After now, at most ' +
      '730 days ahead. Null or absent: until removed.',
  })
  endsAt?: string | null;
}

export class SellerCategoryExceptionAddedBody {
  @ApiProperty({ type: [String], description: 'The new exceptions, in the order asked.' })
  ids!: string[];
}

export class SellerCategoryExceptionActorBody {
  @ApiProperty({ enum: ['member', 'platform'] })
  kind!: 'member' | 'platform';

  @ApiProperty({ nullable: true, type: String })
  displayName!: string | null;
}

export class SellerCategoryExceptionBody {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  categoryId!: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Default-locale name; null once the category is no longer live.',
  })
  categoryName!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: "The department's name for a level 2 category.",
  })
  parentName!: string | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    description: '0 for a department, 1 for a category under it.',
  })
  depth!: number | null;

  @ApiProperty()
  reason!: string;

  @ApiProperty({ nullable: true, type: String, description: 'Null: until removed.' })
  endsAt!: string | null;

  @ApiProperty({ description: 'False once endsAt has passed.' })
  live!: boolean;

  @ApiProperty()
  addedAt!: string;

  @ApiProperty({ type: SellerCategoryExceptionActorBody, nullable: true })
  addedBy!: SellerCategoryExceptionActorBody | null;
}

export class SellerCategoryExceptionListBody {
  @ApiProperty({ type: [SellerCategoryExceptionBody] })
  items!: SellerCategoryExceptionBody[];

  @ApiProperty({ description: 'How many a seller may hold.' })
  max!: number;
}

export class SellerCategoryExceptionRemovedBody {
  @ApiProperty({ enum: [true] })
  removed!: true;
}

/**
 * A seller's category exceptions over HTTP (business activities v2 phase 4; FE-167): the categories
 * an admin opened for one seller outside the seller's business activities. Every route reads the
 * admin session, so a write needs the CSRF token and the admin panel's origin, and a fresh two-step
 * code for `catalog.seller-category-exception.change`. Thin adapters over one use case each, which
 * checks `catalog.business-activity.read` (list) or `.edit` (add, remove).
 */
@ApiTags('catalog')
@RoutePopulation('admin')
@Controller('catalog/admin/sellers/:sellerId/category-exceptions')
export class SellerCategoryExceptionAdminController {
  readonly #logger = new Logger('SellerCategoryExceptionAdminController');

  constructor(
    private readonly listExceptions: SellerCategoryExceptionList,
    private readonly addExceptions: SellerCategoryExceptionAdd,
    private readonly removeException: SellerCategoryExceptionRemove,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: "List a seller's category exceptions",
    description:
      'Needs catalog.business-activity.read. Every exception of the seller, ended ones too ' +
      '(`live: false`), oldest first. The reason is free admin text.',
  })
  @ApiParam(SELLER_PARAM)
  @ApiOkResponse({ type: SellerCategoryExceptionListBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'seller.not-found (malformed id)' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async list(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('sellerId') sellerId: string,
  ): Promise<SellerCategoryExceptionListBody> {
    const result = await this.listExceptions.execute(context, { sellerId });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as SellerCategoryExceptionListBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.seller-category-exception-list', context, outcome);
  }

  @Post()
  @HttpCode(200)
  @ReadsSession()
  @RequiresStepUp('catalog.seller-category-exception.change')
  @ApiOperation({
    summary: 'Open categories for a seller outside their business activities',
    description:
      'Needs catalog.business-activity.edit and a fresh two-step proof of this admin for ' +
      `${STEP_UP} (403 second-factor.required otherwise). Each category must be live on level ` +
      '1 or 2 (`unknown`, `too-deep` or `already-open` on its index). A seller holds at most 20 ' +
      '(409 category-exception.limit with details.max).',
  })
  @ApiParam(SELLER_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: SellerCategoryExceptionAddRequest })
  @ApiOkResponse({ type: SellerCategoryExceptionAddedBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or second-factor.required',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'seller.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'category-exception.limit or category-exception.exists',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async add(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('sellerId') sellerId: string,
    @Body() body: unknown,
  ): Promise<SellerCategoryExceptionAddedBody> {
    const input = closedBody(request, body, ['categoryIds', 'reason'], ['endsAt']);
    let outcome: SellerCategoryExceptionAddedBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.addExceptions.execute(context, { ...input, sellerId });
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as SellerCategoryExceptionAddedBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.seller-category-exception-add', context, outcome);
  }

  @Delete(':exceptionId')
  @HttpCode(200)
  @ReadsSession()
  @RequiresStepUp('catalog.seller-category-exception.change')
  @ApiOperation({
    summary: "Remove one of a seller's category exceptions",
    description:
      'Needs catalog.business-activity.edit and a fresh two-step proof of this admin for ' +
      `${STEP_UP}. The seller's scope narrows at once; existing products and Offers are kept.`,
  })
  @ApiParam(SELLER_PARAM)
  @ApiParam({ name: 'exceptionId', description: 'The exception. A UUID v7.' })
  @ApiHeader(CSRF)
  @ApiOkResponse({ type: SellerCategoryExceptionRemovedBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or second-factor.required',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category-exception.not-found' })
  async remove(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('sellerId') sellerId: string,
    @Param('exceptionId') exceptionId: string,
  ): Promise<SellerCategoryExceptionRemovedBody> {
    const result = await this.removeException.execute(context, { sellerId, exceptionId });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as SellerCategoryExceptionRemovedBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.seller-category-exception-remove', context, outcome);
  }

  private settle<T extends object>(
    msg: string,
    context: CallContext,
    outcome: T | HttpException,
  ): T {
    const failed = outcome instanceof HttpException && outcome.getStatus() >= 500;
    this.#logger[failed ? 'warn' : 'log']({
      msg,
      outcome:
        outcome instanceof HttpException ? (outcome.getResponse() as { code: string }).code : 'ok',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }
}
