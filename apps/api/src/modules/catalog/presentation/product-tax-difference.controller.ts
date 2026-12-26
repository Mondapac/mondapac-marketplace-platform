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
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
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
import {
  ProductTaxDifferenceAccept,
  TAX_DIFFERENCE_MAX,
} from '../application/use-cases/product-tax-difference-accept.use-case';
import { ProductTaxDifferenceReopen } from '../application/use-cases/product-tax-difference-reopen.use-case';
import { ProductTaxReadiness } from '../application/use-cases/product-tax-readiness.use-case';
import { TAX_REASON_MAX, TAX_REASON_MIN } from '../domain/product-tax';
import { answered, closedBody, refusalWith } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';

const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'access.denied': 403,
  'product.not-found': 404,
  'conflict.retry': 409,
  'batch.too-large': 413,
  'access.unavailable': 503,
});

export class ProductTaxReadinessBody {
  @ApiProperty({
    description: 'Published products that differ from their category’s tax and are not accepted.',
  })
  productsToCheck!: number;
}

export class TaxDifferenceGroupRequest {
  @ApiProperty({ description: 'The tax category of the product as the admin saw it.' })
  taxCategoryCode!: string;
  @ApiProperty({ description: 'The tax category its main category gave, as the admin saw it.' })
  categoryTaxCode!: string;
  @ApiProperty({ type: [String], format: 'uuid' }) productIds!: string[];
}

export class TaxDifferenceAcceptRequest {
  @ApiProperty({
    type: [TaxDifferenceGroupRequest],
    description: `The products by the pair they carry, each once: at most ${TAX_DIFFERENCE_MAX}.`,
  })
  differences!: TaxDifferenceGroupRequest[];
  @ApiProperty({
    minLength: TAX_REASON_MIN,
    maxLength: TAX_REASON_MAX,
    description: 'Why the products may differ; one reason for all of them.',
  })
  reason!: string;
}

export class TaxDifferenceReopenRequest {
  @ApiProperty({ type: [String], format: 'uuid', maxItems: TAX_DIFFERENCE_MAX })
  productIds!: string[];
}

export class TaxDifferenceCountsBody {
  @ApiProperty() done!: number;
  @ApiProperty() skipped!: number;
}

export class TaxDifferenceResultBody {
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty({ enum: ['done', 'skipped'] }) outcome!: string;
  @ApiPropertyOptional({
    description:
      'Why it was skipped: product.not-published, tax.changed, tax.already-accepted, ' +
      'tax.not-offered or tax.not-accepted.',
  })
  reason?: string;
}

export class TaxDifferenceBody {
  @ApiProperty({ type: TaxDifferenceCountsBody }) counts!: TaxDifferenceCountsBody;
  @ApiProperty({ type: [TaxDifferenceResultBody], description: 'In the order given.' })
  results!: TaxDifferenceResultBody[];
}

/** Products whose tax category is not their category's (tax section PR 1.5). */
@ApiTags('catalog')
@RoutePopulation('admin')
@ReadsSession()
@Controller('catalog/admin/product-tax-differences')
export class AdminProductTaxDifferenceController {
  readonly #logger = new Logger('AdminProductTaxDifferenceController');

  constructor(
    private readonly readiness: ProductTaxReadiness,
    private readonly acceptDifferences: ProductTaxDifferenceAccept,
    private readonly reopenDifferences: ProductTaxDifferenceReopen,
  ) {}

  @Get('readiness')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Count the products whose tax differs from their category',
    description:
      'Needs catalog.product.view. The number GET catalog/admin/products gives for tax=differs.',
  })
  @ApiOkResponse({ type: ProductTaxReadinessBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async count(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ProductTaxReadinessBody> {
    const result = await this.readiness.execute(context, {});
    const outcome = result.ok
      ? answered<ProductTaxReadinessBody>(response, result.value)
      : refusalWith(STATUS, result.error, response, context);
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }

  @Post('accept')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Accept that products differ from their category’s tax',
    description:
      `Needs catalog.product.approve; refused in an acting-as session. Up to ${TAX_DIFFERENCE_MAX} ` +
      'products with one reason. An acceptance covers exactly the two tax categories named: the ' +
      'product shows as different again once either changes. A product that carries another pair ' +
      'now is skipped. No product changes.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: TaxDifferenceAcceptRequest })
  @ApiOkResponse({ type: TaxDifferenceBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({
    type: ApiErrorBody,
    description: 'product.not-found: an id is no product of the Market; nothing was accepted',
  })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'conflict.retry: another admin won' })
  @ApiPayloadTooLargeResponse({ type: ApiErrorBody, description: 'batch.too-large' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  accept(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<TaxDifferenceBody> {
    return this.#write(
      context,
      response,
      'accept',
      closedBody(request, body, ['differences', 'reason']),
    );
  }

  @Post('reopen')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Take accepted tax differences back',
    description:
      `Needs catalog.product.approve; refused in an acting-as session. Up to ${TAX_DIFFERENCE_MAX} ` +
      'products; they show as different again. A product without an accepted difference is skipped.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: TaxDifferenceReopenRequest })
  @ApiOkResponse({ type: TaxDifferenceBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'product.not-found' })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'conflict.retry' })
  @ApiPayloadTooLargeResponse({ type: ApiErrorBody, description: 'batch.too-large' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  reopen(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<TaxDifferenceBody> {
    return this.#write(context, response, 'reopen', closedBody(request, body, ['productIds']));
  }

  async #write(
    context: CallContext,
    response: Response,
    action: 'accept' | 'reopen',
    input: Record<string, unknown> | HttpException,
  ): Promise<TaxDifferenceBody> {
    let outcome: TaxDifferenceBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const useCase = action === 'accept' ? this.acceptDifferences : this.reopenDifferences;
      const result = await useCase.execute(context, input);
      outcome = result.ok
        ? answered<TaxDifferenceBody>(response, {
            counts: result.value.counts,
            results: [...result.value.results],
          })
        : refusalWith(STATUS, result.error, response, context);
    }
    this.#logger.log({
      msg: `catalog.product-tax-difference-${action}`,
      outcome:
        outcome instanceof HttpException ? (outcome.getResponse() as { code: string }).code : 'ok',
      ...(outcome instanceof HttpException ? {} : outcome.counts),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }
}
