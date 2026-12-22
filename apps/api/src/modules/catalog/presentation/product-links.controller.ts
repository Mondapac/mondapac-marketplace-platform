import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  Logger,
  Param,
  Put,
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
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ProductLinksRead } from '../application/use-cases/product-links-read.use-case';
import { ProductLinksSet } from '../application/use-cases/product-links-set.use-case';
import { MAX_PRODUCT_LINKS } from '../domain/product-links';
import { PRODUCT_SCOPES, PRODUCT_STATUSES } from '../domain/product';
import { answered, closedBody, refusalWith } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';
const PRODUCT_PARAM = { name: 'productId', description: 'The PLATFORM product. A UUID v7.' };

const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'access.denied': 403,
  'product.not-found': 404,
  'product.not-editable': 409,
  'conflict.retry': 409,
  'access.unavailable': 503,
});

export class ProductLinkBody {
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty() productCode!: string;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: "In the Market's default locale; null when the product has no name in it.",
  })
  name!: string | null;
  @ApiProperty({ enum: PRODUCT_SCOPES }) scope!: string;
  @ApiProperty({ enum: PRODUCT_STATUSES }) status!: string;
  @ApiProperty({ description: 'The admin pause is on.' }) paused!: boolean;
  @ApiProperty({
    description:
      'A buyer sees it in the row (published, not paused). A link that is not is kept and skipped.',
  })
  shown!: boolean;
}

export class ProductLinksBody {
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty({ description: 'The most links the product may hold.', example: MAX_PRODUCT_LINKS })
  max!: number;
  @ApiProperty({ type: [ProductLinkBody], description: 'In the order the row shows them.' })
  links!: ProductLinkBody[];
}

export class ProductLinksSetRequest {
  @ApiProperty({
    type: [String],
    maxItems: MAX_PRODUCT_LINKS,
    description:
      'The ordered product ids; none twice, not the product itself; an empty list clears it. ' +
      'A product new to the list must be published.',
  })
  linkedProductIds!: string[];
}

function log(logger: Logger, msg: string, context: CallContext, outcome: unknown): void {
  logger.log({
    msg,
    outcome:
      outcome instanceof HttpException ? (outcome.getResponse() as { code: string }).code : 'ok',
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/**
 * The related products picked for a PLATFORM product's page (related products phase 5): the card of
 * the admin product form. Read by the storefront through the showcase source `picked`.
 */
@ApiTags('catalog')
@RoutePopulation('admin')
@ReadsSession()
@Controller('catalog/admin/platform-products/:productId/related-products')
export class AdminProductLinksController {
  readonly #logger = new Logger('AdminProductLinksController');

  constructor(
    private readonly read: ProductLinksRead,
    private readonly setLinks: ProductLinksSet,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Read the related products picked for a product',
    description:
      'Needs catalog.platform-product.edit. The picked products in list order, with code, name, ' +
      'status and whether a buyer sees each. A SELLER product and an unknown id are one ' +
      'product.not-found.',
  })
  @ApiParam(PRODUCT_PARAM)
  @ApiOkResponse({ type: ProductLinksBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'product.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async view(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') productId: string,
  ): Promise<ProductLinksBody> {
    const result = await this.read.execute(context, { productId });
    const outcome = result.ok
      ? answered<ProductLinksBody>(response, result.value)
      : refusalWith(STATUS, result.error, response, context);
    log(this.#logger, 'catalog.product-links-read', context, outcome);
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }

  @Put()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Set the related products picked for a product',
    description:
      'Needs catalog.platform-product.edit; refused in an acting-as session. Makes the list ' +
      `exactly the ids sent, in that order: at most ${MAX_PRODUCT_LINKS}, none twice, not the ` +
      'product itself; an empty list clears it. A product new to the list must be a published ' +
      'product of the Market (either scope); one already in it may stay. The product version does ' +
      'not change.',
  })
  @ApiParam(PRODUCT_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: ProductLinksSetRequest })
  @ApiOkResponse({ type: ProductLinksBody })
  @ApiBadRequestResponse({
    type: ApiErrorBody,
    description:
      'validation.failed (details.fields: type, format, too-many, self, duplicate, not-linkable)',
  })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'product.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'product.not-editable (discarded, matched or retired) or conflict.retry (another save of ' +
      'the same list won: read it again)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async put(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') productId: string,
    @Body() body: unknown,
  ): Promise<ProductLinksBody> {
    const input = closedBody(request, body, ['linkedProductIds']);
    let outcome: ProductLinksBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.setLinks.execute(context, { ...input, productId });
      outcome = result.ok
        ? answered<ProductLinksBody>(response, result.value)
        : refusalWith(STATUS, result.error, response, context);
    }
    log(this.#logger, 'catalog.product-links-set', context, outcome);
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }
}
