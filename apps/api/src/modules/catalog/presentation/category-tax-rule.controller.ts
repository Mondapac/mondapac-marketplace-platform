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
  Query,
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
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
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
import { CategoryMoveTaxDraft } from '../application/use-cases/category-move-tax-draft.use-case';
import { CategoryTaxReadiness } from '../application/use-cases/category-tax-readiness.use-case';
import { CategoryTaxRuleDraft } from '../application/use-cases/category-tax-rule-draft.use-case';
import { CategoryTaxRuleHistory } from '../application/use-cases/category-tax-rule-history.use-case';
import { CategoryTaxRuleRead } from '../application/use-cases/category-tax-rule-read.use-case';
import { CategoryTaxRuleSet } from '../application/use-cases/category-tax-rule-set.use-case';
import { CATEGORY_ADMIN_STATUS } from './category-admin.controller';
import {
  CategoryMoveTaxDraftRequest,
  CategoryTaxDraftBody,
  CategoryTaxReadinessBody,
  CategoryTaxRuleBody,
  CategoryTaxRuleDraftRequest,
  CategoryTaxRuleHistoryBody,
  CategoryTaxRuleSetRequest,
} from './category-tax-rule.dto';
import { answered, closedBody, refusalWith } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const CATEGORY_PARAM = { name: 'categoryId', description: 'The category. A UUID v7.' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';
const INVALID = 'validation.failed (details.fields)';
const STALE = 'conflict.stale (the tree or a tax rule changed since), category.not-editable';

type Refusal = Parameters<typeof refusalWith>[1];

/** A number of the query string; anything else becomes -1, which the use case refuses. */
const numberOf = (raw: string): number => (/^\d{1,9}$/.test(raw) ? Number(raw) : -1);

/**
 * The tax rule of a category in the admin panel (ADR-0073 decision 8; tax section PR 1.3): what a
 * new product in the category starts with. Nothing here changes a product. A change is a draft,
 * then a two-step code for that draft, then the change (decision 10.1).
 */
@ApiTags('catalog')
@RoutePopulation('admin')
@ReadsSession()
@Controller('catalog/admin/categories/:categoryId')
export class AdminCategoryTaxRuleController {
  readonly #logger = new Logger('AdminCategoryTaxRuleController');

  constructor(
    private readonly read: CategoryTaxRuleRead,
    private readonly history: CategoryTaxRuleHistory,
    private readonly draftRule: CategoryTaxRuleDraft,
    private readonly setRule: CategoryTaxRuleSet,
    private readonly draftMove: CategoryMoveTaxDraft,
  ) {}

  @Get('tax-rule')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Read the tax rule of a category',
    description:
      'Needs catalog.category-tree.view. What the category says itself, what its parent gives, ' +
      'what a new product in it starts with, and the published products there by the tax category ' +
      'they carry now.',
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiOkResponse({ type: CategoryTaxRuleBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async view(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
  ): Promise<CategoryTaxRuleBody> {
    return this.#answer('catalog.category-tax-rule-read', context, response, () =>
      this.read.execute(context, { categoryId }),
    );
  }

  @Get('tax-rule/history')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Read the history of a category tax rule',
    description:
      'Needs catalog.category-tree.view. Every version, newest first, with its value, reason, ' +
      'author and time. Paged by `after`, the last version of the page before.',
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiQuery({ name: 'after', required: false, description: 'A version.' })
  @ApiQuery({ name: 'limit', required: false, description: '1 to 50; 10 when left out.' })
  @ApiOkResponse({ type: CategoryTaxRuleHistoryBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: INVALID })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found (a malformed id)' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async versions(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Query() query: Record<string, unknown>,
  ): Promise<CategoryTaxRuleHistoryBody> {
    const input = Object.fromEntries(
      Object.entries(query).map(([key, value]) => [
        key,
        (key === 'after' || key === 'limit') && typeof value === 'string' ? numberOf(value) : value,
      ]),
    );
    return this.#answer('catalog.category-tax-rule-history', context, response, () =>
      this.history.execute(context, { ...input, categoryId }),
    );
  }

  @Post('tax-rule/drafts')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Prepare a new tax rule for a category',
    description:
      'Needs the protected key catalog.category-tax.manage; refused in an acting-as session. ' +
      'Stores the choice and its reason for 30 minutes and answers what it will change. Nothing ' +
      'else is written: ask a two-step code for `subject` and send the draft to POST tax-rule.',
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: CategoryTaxRuleDraftRequest })
  @ApiOkResponse({ type: CategoryTaxDraftBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: INVALID })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: `${STALE} or category.tax-rule-unchanged`,
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async prepare(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Body() body: unknown,
  ): Promise<CategoryTaxDraftBody> {
    const input = closedBody(
      request,
      body,
      ['treeVersion', 'choice', 'reason'],
      ['taxCategoryCode'],
    );
    return this.#answer('catalog.category-tax-rule-draft', context, response, () =>
      input instanceof HttpException
        ? input
        : this.draftRule.execute(context, { ...input, categoryId }),
    );
  }

  @Post('tax-rule')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Set the tax rule of a category',
    description:
      'Needs the protected key catalog.category-tax.manage and a fresh two-step code of this admin ' +
      "given for the draft's `subject` (action catalog.category-tax.change); refused in an " +
      "acting-as session. Applies the admin's own draft: the rule's next version, its history and " +
      'an audit entry. No product changes. The tree version goes up by one.',
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: CategoryTaxRuleSetRequest })
  @ApiOkResponse({ type: CategoryTaxRuleBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: INVALID })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or second-factor.required',
  })
  @ApiNotFoundResponse({
    type: ApiErrorBody,
    description: 'category.not-found or category.tax-draft-not-found',
  })
  @ApiConflictResponse({ type: ApiErrorBody, description: STALE })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async set(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Body() body: unknown,
  ): Promise<CategoryTaxRuleBody> {
    const input = closedBody(request, body, ['draftId']);
    return this.#answer('catalog.category-tax-rule-set', context, response, () =>
      input instanceof HttpException
        ? input
        : this.setRule.execute(context, { ...input, categoryId }),
    );
  }

  @Post('move/tax-draft')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Prepare a category move that changes inherited tax',
    description:
      'Needs the protected keys catalog.category-tree.restructure and catalog.category-tax.manage; ' +
      'refused in an acting-as session. Stores the move for 30 minutes and answers its tax effect. ' +
      'Nothing moves: ask a two-step code for `subject`, then send `draftId` as `taxDraftId` to ' +
      'POST move.',
  })
  @ApiParam(CATEGORY_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: CategoryMoveTaxDraftRequest })
  @ApiOkResponse({ type: CategoryTaxDraftBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: INVALID })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({
    type: ApiErrorBody,
    description: 'category.not-found or category.parent-not-found',
  })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      `${STALE}, category.tax-draft-not-needed (the move changes no inherited tax), ` +
      'category.move-unchanged or category.sibling-name-taken (details.fields)',
  })
  @ApiUnprocessableEntityResponse({
    type: ApiErrorBody,
    description: 'category.cycle or category.depth-exceeded (details.max)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async prepareMove(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Body() body: unknown,
  ): Promise<CategoryTaxDraftBody> {
    const input = closedBody(request, body, ['treeVersion', 'parentId']);
    return this.#answer('catalog.category-move-tax-draft', context, response, () =>
      input instanceof HttpException
        ? input
        : this.draftMove.execute(context, { ...input, categoryId }),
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
          : refusalWith(CATEGORY_ADMIN_STATUS, result.error, response, context);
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

/**
 * The categories of the readiness list on the Tax settings page (tax section PR 1.1): counts only. Its
 * own path, so it never meets the route of one category.
 */
@ApiTags('catalog')
@RoutePopulation('admin')
@ReadsSession()
@Controller('catalog/admin/category-tax')
export class AdminCategoryTaxReadinessController {
  constructor(private readonly read: CategoryTaxReadiness) {}

  @Get('readiness')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Count the categories without a tax rule',
    description:
      'Needs catalog.category-tree.view. The live categories, and those where neither the category ' +
      'nor one above it says a tax category. "The seller must choose" is a rule.',
  })
  @ApiOkResponse({ type: CategoryTaxReadinessBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async counts(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CategoryTaxReadinessBody> {
    const result = await this.read.execute(context, {});
    const answer = result.ok
      ? answered<CategoryTaxReadinessBody>(response, result.value)
      : refusalWith(CATEGORY_ADMIN_STATUS, result.error, response, context);
    if (answer instanceof HttpException) throw answer;
    return answer;
  }
}
