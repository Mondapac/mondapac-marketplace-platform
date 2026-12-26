import {
  Body,
  Controller,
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
  ApiPayloadTooLargeResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ProductTaxCorrectionConfirm } from '../application/use-cases/product-tax-correction-confirm.use-case';
import { ProductTaxCorrectionDraft } from '../application/use-cases/product-tax-correction-draft.use-case';
import { ProductTaxCorrectionOptions } from '../application/use-cases/product-tax-correction-options.use-case';
import { ProductTaxCorrectionRead } from '../application/use-cases/product-tax-correction-read.use-case';
import { TAX_REASON_MAX, TAX_REASON_MIN } from '../domain/product-tax';
import {
  TAX_CORRECTION_DRAFT_MINUTES,
  TAX_CORRECTION_MAX,
  TAX_CORRECTION_SKIPS,
} from '../domain/product-tax-correction';
import { CategoryTaxOptionBody } from './category-tax-rule.dto';
import { answered, closedBody, fail, refusalWith } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';
const SECOND_ADMIN = 'tax.second-admin-no-step (a second admin is required for tax changes)';

/** A refusal of these use cases; one for a missing two-step code names its action. */
type Refusal = Parameters<typeof refusalWith>[1] & { readonly actionKey?: string };

const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'access.denied': 403,
  'product.not-found': 404,
  'tax-correction.not-found': 404,
  'conflict.retry': 409,
  'tax.second-admin-no-step': 409,
  'batch.too-large': 413,
  'access.unavailable': 503,
});

export class TaxCorrectionOptionsBody {
  @ApiProperty({
    type: [CategoryTaxOptionBody],
    description: 'The tax categories the Market offers, in its order.',
  })
  taxCategories!: CategoryTaxOptionBody[];
}

export class TaxCorrectionDraftRequest {
  @ApiProperty({ type: [String], format: 'uuid', minItems: 1, maxItems: TAX_CORRECTION_MAX })
  productIds!: string[];
  @ApiProperty({
    enum: ['category', 'tax-category'],
    description: 'The tax category each product’s own category gives, or one for all of them.',
  })
  target!: string;
  @ApiPropertyOptional({
    description: 'A tax category of the Market; only and always with `tax-category`.',
  })
  taxCategoryCode?: string;
  @ApiProperty({
    minLength: TAX_REASON_MIN,
    maxLength: TAX_REASON_MAX,
    description: 'Why; one reason for all of them. The sellers read it in the product’s history.',
  })
  reason!: string;
}

export class TaxCorrectionPreparedBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({
    description: 'What to ask the two-step code for (action catalog.tax-category.override).',
  })
  subject!: string;
  @ApiProperty({ format: 'date-time' }) expiresAt!: string;
}

export class TaxCorrectionGroupBody {
  @ApiProperty() fromTaxCode!: string;
  @ApiProperty() toTaxCode!: string;
  @ApiProperty() products!: number;
}

export class TaxCorrectionSkippedBody {
  @ApiProperty({ enum: TAX_CORRECTION_SKIPS }) code!: string;
  @ApiProperty() products!: number;
}

export class TaxCorrectionDraftBody {
  @ApiProperty({
    type: TaxCorrectionPreparedBody,
    nullable: true,
    description: 'Null when no product can be corrected: nothing was stored.',
  })
  draft!: TaxCorrectionPreparedBody | null;
  @ApiProperty({ description: 'How many products it corrects.' }) products!: number;
  @ApiProperty({ type: [TaxCorrectionGroupBody] }) groups!: TaxCorrectionGroupBody[];
  @ApiProperty({ type: [TaxCorrectionSkippedBody] }) skipped!: TaxCorrectionSkippedBody[];
  @ApiProperty({ description: 'The sellers who get a mail.' }) sellers!: number;
  @ApiProperty({ description: 'Products that will then differ from their category.' })
  differ!: number;
  @ApiProperty({ description: 'Products whose seller has a version waiting for review.' })
  pending!: number;
}

export class TaxCorrectionBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({
    enum: ['queued', 'running', 'done'],
    description: 'The products are all handled once `waiting` is 0; `done` once the mails are too.',
  })
  state!: string;
  @ApiProperty() waiting!: number;
  @ApiProperty() corrected!: number;
  @ApiProperty() failed!: number;
  @ApiProperty({ type: [TaxCorrectionSkippedBody] }) skipped!: TaxCorrectionSkippedBody[];
}

/** An admin corrects the tax category of sellers' products (tax section PR 1.6). */
@ApiTags('catalog')
@RoutePopulation('admin')
@ReadsSession()
@Controller('catalog/admin/product-tax-corrections')
export class AdminProductTaxCorrectionController {
  readonly #logger = new Logger('AdminProductTaxCorrectionController');

  constructor(
    private readonly readOptions: ProductTaxCorrectionOptions,
    private readonly prepareBatch: ProductTaxCorrectionDraft,
    private readonly confirmBatch: ProductTaxCorrectionConfirm,
    private readonly readBatch: ProductTaxCorrectionRead,
  ) {}

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Prepare a tax correction of sellers’ products',
    description:
      'Needs the protected key catalog.tax-category.override; refused in an acting-as session. ' +
      `Stores one product or up to ${TAX_CORRECTION_MAX} with the tax category each has and gets, ` +
      `for ${TAX_CORRECTION_DRAFT_MINUTES} minutes, and answers what it will do. No product ` +
      'changes: ask a two-step code for `draft.subject`, then confirm.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: TaxCorrectionDraftRequest })
  @ApiOkResponse({ type: TaxCorrectionDraftBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({
    type: ApiErrorBody,
    description: 'product.not-found: an id is no product of the Market; nothing was stored',
  })
  @ApiConflictResponse({ type: ApiErrorBody, description: SECOND_ADMIN })
  @ApiPayloadTooLargeResponse({ type: ApiErrorBody, description: 'batch.too-large' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  prepare(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<TaxCorrectionDraftBody> {
    const input = closedBody(
      request,
      body,
      ['productIds', 'target', 'reason'],
      ['taxCategoryCode'],
    );
    return this.#answer('catalog.product-tax-correction-draft', context, response, () =>
      input instanceof HttpException ? input : this.prepareBatch.execute(context, input),
    );
  }

  @Post(':correctionId/confirm')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Confirm a prepared tax correction',
    description:
      'Needs the protected key catalog.tax-category.override and a fresh two-step code of this ' +
      'admin given for the `subject` of the batch (its id, version and digest); refused in an ' +
      'acting-as session. Queues the batch: a worker publishes a new version of each product and ' +
      'mails each seller once. Orders already placed do not change.',
  })
  @ApiParam({ name: 'correctionId', description: 'The prepared batch. A UUID v7.' })
  @ApiHeader(CSRF)
  @ApiOkResponse({ type: TaxCorrectionBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description:
      'access.denied, request.csrf, second-factor.required or second-factor.enrolment-required ' +
      '(details.actionKey)',
  })
  @ApiNotFoundResponse({
    type: ApiErrorBody,
    description: 'tax-correction.not-found: unknown, of another admin, confirmed or too old',
  })
  @ApiConflictResponse({ type: ApiErrorBody, description: SECOND_ADMIN })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  confirm(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('correctionId') correctionId: string,
    @Body() body: unknown,
  ): Promise<TaxCorrectionBody> {
    const input = closedBody(request, body, []);
    return this.#answer('catalog.product-tax-correction-confirm', context, response, () =>
      input instanceof HttpException ? input : this.confirmBatch.execute(context, { correctionId }),
    );
  }

  @Get('options')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'The tax categories a correction can give',
    description: 'Needs the protected key catalog.tax-category.override. Market configuration.',
  })
  @ApiOkResponse({ type: TaxCorrectionOptionsBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  options(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<TaxCorrectionOptionsBody> {
    return this.#answer('catalog.product-tax-correction-options', context, response, () =>
      this.readOptions.execute(context, {}),
    );
  }

  @Get(':correctionId')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Read how far a tax correction is',
    description:
      'Needs the protected key catalog.tax-category.override. A confirmed batch of this admin.',
  })
  @ApiParam({ name: 'correctionId', description: 'The batch. A UUID v7.' })
  @ApiOkResponse({ type: TaxCorrectionBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'tax-correction.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  read(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('correctionId') correctionId: string,
  ): Promise<TaxCorrectionBody> {
    return this.#answer('catalog.product-tax-correction-read', context, response, () =>
      this.readBatch.execute(context, { correctionId }),
    );
  }

  /** Runs the use case, logs its outcome by code and maps a refusal to the error format. */
  async #answer<B extends object>(
    msg: string,
    context: CallContext,
    response: Response,
    run: () => HttpException | Promise<Result<object, Refusal>>,
  ): Promise<B> {
    const result = await run();
    const outcome =
      result instanceof HttpException
        ? result
        : result.ok
          ? answered<B>(response, result.value)
          : result.error.actionKey !== undefined
            ? fail(403, result.error.code, { actionKey: result.error.actionKey })
            : refusalWith(STATUS, result.error, response, context);
    this.#logger.log({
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
