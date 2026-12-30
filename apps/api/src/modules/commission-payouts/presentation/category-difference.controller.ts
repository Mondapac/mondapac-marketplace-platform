import { Body, Controller, Get, Header, HttpCode, Logger, Param, Post, Req } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { CancelCategoryDifference } from '../application/use-cases/cancel-category-difference.use-case';
import { PreviewCategoryDifference } from '../application/use-cases/preview-category-difference.use-case';
import { ScheduleCategoryDifference } from '../application/use-cases/schedule-category-difference.use-case';
import { ViewCategoryDifferences } from '../application/use-cases/view-category-differences.use-case';
import {
  CancelCategoryDifferenceRequest,
  CategoryDifferenceChangeRequest,
  CategoryDifferencePreviewBody,
  categoryDifferencePreviewBody,
  CategoryDifferenceRefBody,
  CategoryDifferencesBody,
  categoryDifferencesBody,
  ScheduleCategoryDifferenceRequest,
} from './category-difference.dto';
import { answered, closedBody } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const DENIED = { ...ERROR, description: 'access.denied or request.csrf' };
const CODE_DENIED = {
  ...ERROR,
  description:
    'access.denied, request.csrf or second-factor.required (details.actionKey, details.subject)',
};
const NOT_FOUND = { ...ERROR, description: 'commission-payouts.category-not-found' };
const CONFLICT = {
  ...ERROR,
  description:
    'commission-payouts.version-conflict (it changed since), ' +
    'commission-payouts.category-change-pending (a change waits of this category, or of one above or ' +
    'below it: details.category) or commission-payouts.seller-changes-pending (waiting rates of ' +
    'single sellers were given a shorter wait than they would need after this one: details.sellers ' +
    'names the first, details.total counts them)',
};
const UNAVAILABLE = {
  ...ERROR,
  description: 'commission-payouts.rate-unavailable or commission-payouts.unavailable',
};
const CHANGE = ['categoryId', 'differenceBps', 'startsOn', 'followsId'];

/**
 * The commission differences of categories, for admins (ADR-0077; Settings > Commission and payouts >
 * Commission by category). Thin adapters: each use case does its work behind its gate, and spends the
 * two-step code itself.
 */
@ApiTags('commission-payouts')
@RoutePopulation('admin')
@ReadsSession()
@Controller('commission-payouts/admin/category-differences')
export class AdminCategoryDifferenceController {
  readonly #logger = new Logger('AdminCategoryDifferenceController');

  constructor(
    private readonly view: ViewCategoryDifferences,
    private readonly previewChange: PreviewCategoryDifference,
    private readonly scheduleChange: ScheduleCategoryDifference,
    private readonly cancelChange: CancelCategoryDifference,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "The categories' commission differences and their changes (admin)",
    description:
      'Needs commission-payouts.market-commission.view; refused in an acting-as session. A product ' +
      'counts in its primary category; the nearest category with a difference, from it up, decides. A ' +
      'difference is never added to a rate a seller has of its own.',
  })
  @ApiOkResponse({ type: CategoryDifferencesBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async index(@Call() context: CallContext): Promise<CategoryDifferencesBody> {
    return categoryDifferencesBody(
      await answered(this.#logger, 'view-category-differences-route', context, null, () =>
        this.view.execute(context, {}),
      ),
    );
  }

  @Post('preview')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "What a change of a category's commission difference would do (admin)",
    description:
      'Needs commission-payouts.market-commission.manage (protected); refused in an acting-as session. ' +
      'Stores nothing. Answers the commission before and after, the first day the change may start on, ' +
      'and the `subject` its two-step code is asked for.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: CategoryDifferenceChangeRequest })
  @ApiOkResponse({ type: CategoryDifferencePreviewBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async preview(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: Record<string, unknown>,
  ): Promise<CategoryDifferencePreviewBody> {
    return categoryDifferencePreviewBody(
      await answered(
        this.#logger,
        'preview-category-difference-route',
        context,
        closedBody(request, body, CHANGE),
        () => this.previewChange.execute(context, body),
      ),
    );
  }

  @Post('versions')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "Schedule a change of a category's commission difference (admin)",
    description:
      'Needs commission-payouts.market-commission.manage (protected), a reason and a fresh two-step code ' +
      "given for the preview's `subject` (action commission-payouts.market-commission.schedule); " +
      'refused in an acting-as session. What is worse for sellers starts 30 days later at the ' +
      'earliest and they are told; what is better 72 hours later; anything else at once. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ScheduleCategoryDifferenceRequest })
  @ApiCreatedResponse({ type: CategoryDifferenceRefBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE_DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  schedule(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: Record<string, unknown>,
  ): Promise<CategoryDifferenceRefBody> {
    return answered(
      this.#logger,
      'schedule-category-difference-route',
      context,
      closedBody(request, body, [...CHANGE, 'reason']),
      () => this.scheduleChange.execute(context, body),
    );
  }

  @Post('versions/:versionId/cancel')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "Cancel a change of a category's commission difference before its start (admin)",
    description:
      'Needs commission-payouts.market-commission.manage (protected), a reason and a fresh two-step code ' +
      "given for the change's id (action commission-payouts.market-commission.cancel); refused in an " +
      'acting-as session. Sellers who were told of the change are told again. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'versionId', format: 'uuid' })
  @ApiBody({ type: CancelCategoryDifferenceRequest })
  @ApiOkResponse({ type: CategoryDifferenceRefBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE_DENIED)
  @ApiNotFoundResponse({
    ...ERROR,
    description: 'commission-payouts.market-commission-not-found',
  })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'commission-payouts.version-conflict or commission-payouts.market-commission-started',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  cancel(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('versionId') versionId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<CategoryDifferenceRefBody> {
    return answered(
      this.#logger,
      'cancel-category-difference-route',
      context,
      closedBody(request, body, ['reason']),
      () => this.cancelChange.execute(context, { ...body, versionId }),
    );
  }
}
