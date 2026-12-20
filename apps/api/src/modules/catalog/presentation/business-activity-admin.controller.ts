import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  Logger,
  Delete,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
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
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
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
import { BusinessActivityCreate } from '../application/use-cases/business-activity-create.use-case';
import { BusinessActivityBulk } from '../application/use-cases/business-activity-bulk.use-case';
import { BusinessActivityImpact } from '../application/use-cases/business-activity-impact.use-case';
import { BusinessActivityReach } from '../application/use-cases/business-activity-reach.use-case';
import { BusinessActivityCategoryTree } from '../application/use-cases/business-activity-category-tree.use-case';
import { BusinessActivityRevisionList } from '../application/use-cases/business-activity-revision-list.use-case';
import { BusinessActivityActivate } from '../application/use-cases/business-activity-activate.use-case';
import { BusinessActivityDeactivate } from '../application/use-cases/business-activity-deactivate.use-case';
import { BusinessActivityDelete } from '../application/use-cases/business-activity-delete.use-case';
import { BusinessActivityEdit } from '../application/use-cases/business-activity-edit.use-case';
import { BusinessActivityGet } from '../application/use-cases/business-activity-get.use-case';
import { BusinessActivityList } from '../application/use-cases/business-activity-list.use-case';
import {
  BusinessActivityBulkBody,
  BusinessActivityBulkRequest,
  BusinessActivityDeactivateRequest,
  BusinessActivityDeletedBody,
  BusinessActivityImpactBody,
  BusinessActivityReachBody,
  BusinessActivityCategoryTreeBody,
  BusinessActivityRevisionListBody,
  BusinessActivityRetiredBody,
  BusinessActivityVersionRequest,
  BusinessActivityCreateRequest,
  BusinessActivityEditRequest,
  BusinessActivityListBody,
  BusinessActivityWrapBody,
} from './business-activity.dto';
import { closedBody, numericQuery, pageQuery, refusalWith, type Refusal } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

/**
 * The HTTP status of each refusal of the admin business-activity routes. A malformed request is
 * 400; an unknown activity is 404; a taken code or name and a stale version are 409; a name or
 * description that asserts a certification is 422; a missing dependency is 503.
 */
export const BUSINESS_ACTIVITY_ADMIN_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'business-activity.not-found': 404,
  'business-activity.code-taken': 409,
  'business-activity.name-taken': 409,
  'conflict.stale': 409,
  'business-activity.in-use': 409,
  'business-activity.not-inactive': 409,
  'business-activity.already-inactive': 409,
  'business-activity.already-active': 409,
  'business-activity.claim-word': 422,
  'access.unavailable': 503,
});

const refusal = (error: Refusal, response: Response, context?: CallContext): HttpException =>
  refusalWith(
    BUSINESS_ACTIVITY_ADMIN_STATUS,
    error,
    response,
    context,
    'catalog.business-activity-admin-unmapped-refusal',
  );

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';
const ACTIVITY_PARAM = { name: 'activityId', description: 'The business activity. A UUID v7.' };
const CONTENT_KEYS = ['code', 'description', 'categoryIds', 'reviewChecklist'] as const;

/**
 * Business-activity administration over HTTP (catalog business-activity package): list, read,
 * create and edit the activities of the request's Market. Every route reads the admin session
 * (`@ReadsSession`), so a write needs the CSRF token and the admin panel's origin; JSON only,
 * closed bodies. Thin adapters: each route calls one use case through its gate, which checks
 * `catalog.business-activity.read` (reads) or `.edit` (writes), and maps the answer to the error
 * format `{ statusCode, code, details? }`.
 */
@ApiTags('catalog')
@RoutePopulation('admin')
@Controller('catalog/admin/business-activities')
export class BusinessActivityAdminController {
  readonly #logger = new Logger('BusinessActivityAdminController');

  constructor(
    private readonly listActivities: BusinessActivityList,
    private readonly getActivity: BusinessActivityGet,
    private readonly createActivity: BusinessActivityCreate,
    private readonly editActivity: BusinessActivityEdit,
    private readonly impactOf: BusinessActivityImpact,
    private readonly deactivateActivity: BusinessActivityDeactivate,
    private readonly activateActivity: BusinessActivityActivate,
    private readonly deleteActivity: BusinessActivityDelete,
    private readonly bulkActivities: BusinessActivityBulk,
    private readonly reachOf: BusinessActivityReach,
    private readonly categoryTree: BusinessActivityCategoryTree,
    private readonly revisionList: BusinessActivityRevisionList,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'List business activities',
    description:
      'Needs catalog.business-activity.read. Read by page number (`page`, `pageSize`, with a ' +
      'total) or Previous and Next (`paging=prev-next`), sorted by `sort` (code, status, created, ' +
      'updated, sellers) and `direction`; or, as the older panel and the pickers do, keyset-paged by code: ' +
      'send `nextAfterId` of the previous page as `afterId` (`afterId`/`limit` do not mix with the ' +
      'page keys). `status` filters; `createdFrom` (inclusive) and `createdTo` (exclusive), ISO 8601 instants with an offset, filter by creation time; `q` (older name `search`) matches a name in any locale or ' +
      'the code. `pageSize` and `limit` are 1 to 100. Each row names the `actions` the caller ' +
      'may run.',
  })
  @ApiQuery({ name: 'status', required: false, enum: ['active', 'inactive'] })
  @ApiQuery({
    name: 'createdFrom',
    required: false,
    description:
      'ISO 8601 instant with an offset or Z; activities created at or after it (inclusive).',
  })
  @ApiQuery({
    name: 'createdTo',
    required: false,
    description:
      'ISO 8601 instant with an offset or Z; activities created before it (exclusive), after createdFrom.',
  })
  @ApiQuery({
    name: 'categoryId',
    required: false,
    description: 'Only activities that link this category directly.',
  })
  @ApiQuery({
    name: 'onlyWithoutCategories',
    required: false,
    description: 'true: only activities that link no category.',
  })
  @ApiQuery({
    name: 'onlyUnused',
    required: false,
    description:
      'true: only activities no seller carries (page-numbered reads only). When the seller counts ' +
      'cannot be read the filter keeps every row.',
  })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'search', required: false, deprecated: true, description: 'Older name of q.' })
  @ApiQuery({
    name: 'sort',
    required: false,
    enum: ['code', 'status', 'created', 'updated', 'sellers'],
  })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiQuery({ name: 'afterId', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ type: BusinessActivityListBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async list(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<BusinessActivityListBody> {
    const result = await this.listActivities.execute(context, numericQuery(pageQuery(query)));
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as BusinessActivityListBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.business-activity-list', context, outcome);
  }

  @Post('bulk/activate')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Activate up to 50 business activities',
    description:
      'Needs catalog.business-activity.edit. Each activity is changed on its own with its version ' +
      'read now; the answer names each result.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: BusinessActivityBulkRequest })
  @ApiOkResponse({ type: BusinessActivityBulkBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  bulkActivate(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<BusinessActivityBulkBody> {
    return this.bulk('activate', context, request, response, body);
  }

  @Post('bulk/deactivate')
  @HttpCode(200)
  @ReadsSession()
  @RequiresStepUp('catalog.business-activity.retire')
  @ApiOperation({
    summary: 'Deactivate up to 50 business activities',
    description:
      'Needs catalog.business-activity.edit and a fresh two-step proof of this admin for ' +
      'catalog.business-activity.retire (403 second-factor.required otherwise). `reason` is ' +
      "required; `replacementActivityId` is required for each activity that is any seller's main one.",
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: BusinessActivityBulkRequest })
  @ApiOkResponse({ type: BusinessActivityBulkBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or second-factor.required',
  })
  bulkDeactivate(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<BusinessActivityBulkBody> {
    return this.bulk('deactivate', context, request, response, body);
  }

  @Post('bulk/delete')
  @HttpCode(200)
  @ReadsSession()
  @RequiresStepUp('catalog.business-activity.retire')
  @ApiOperation({
    summary: 'Delete up to 50 unused business activities',
    description:
      'Needs catalog.business-activity.edit and a fresh two-step proof of this admin for ' +
      'catalog.business-activity.retire. An activity a seller carries is not deleted ' +
      '(business-activity.in-use in its result).',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: BusinessActivityBulkRequest })
  @ApiOkResponse({ type: BusinessActivityBulkBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or second-factor.required',
  })
  bulkDelete(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<BusinessActivityBulkBody> {
    return this.bulk('delete', context, request, response, body);
  }

  @Get('reach')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Preview what a set of category branches reaches',
    description:
      'Needs catalog.business-activity.read. `categoryIds` is a comma-separated list (at most ' +
      '100 UUIDs, saved or not): the departments, categories, product categories, published ' +
      'products and platform products a seller of the activity would reach (the same scope as ' +
      "the seller's picker). With `activityId`, `removed` counts what the change takes from the " +
      'saved activity and the sellers carrying it. Reads only.',
  })
  @ApiQuery({ name: 'categoryIds', required: false })
  @ApiQuery({ name: 'activityId', required: false })
  @ApiOkResponse({ type: BusinessActivityReachBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'business-activity.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async reach(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<BusinessActivityReachBody> {
    const result = await this.reachOf.execute(context, query);
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as BusinessActivityReachBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.business-activity-reach', context, outcome);
  }

  @Get('category-tree')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'The category branches an activity may link',
    description:
      'Needs catalog.business-activity.read. Live categories on level 1 and 2, depth first, ' +
      'each with the live categories below it and the published products it reaches, and the ' +
      "Market's locales.",
  })
  @ApiOkResponse({ type: BusinessActivityCategoryTreeBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async branches(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<BusinessActivityCategoryTreeBody> {
    const result = await this.categoryTree.execute(context, query);
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as BusinessActivityCategoryTreeBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.business-activity-category-tree', context, outcome);
  }

  @Get(':activityId/revisions')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'The history of a business activity',
    description:
      'Needs catalog.business-activity.read. Newest first, each with who, when, the action, the ' +
      'reason and its changes against the revision before. Keyset paged: `after` is the `next` ' +
      'of the last page, `limit` 1 to 50 (default 20). The author is an admin display name, ' +
      'never an address.',
  })
  @ApiParam(ACTIVITY_PARAM)
  @ApiQuery({ name: 'after', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ type: BusinessActivityRevisionListBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'business-activity.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async revisions(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('activityId') activityId: string,
    @Query() query: Record<string, unknown>,
  ): Promise<BusinessActivityRevisionListBody> {
    const result = await this.revisionList.execute(context, { ...query, activityId });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as BusinessActivityRevisionListBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.business-activity-revision-list', context, outcome);
  }

  @Get(':activityId/impact')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'What retiring a business activity would touch',
    description:
      'Needs catalog.business-activity.read. Counts of sellers, sellers with it as main activity ' +
      'and published products; a count is null when it could not be read.',
  })
  @ApiParam(ACTIVITY_PARAM)
  @ApiOkResponse({ type: BusinessActivityImpactBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'business-activity.not-found' })
  async impact(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('activityId') activityId: string,
  ): Promise<BusinessActivityImpactBody> {
    const result = await this.impactOf.execute(context, { activityId });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as BusinessActivityImpactBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.business-activity-impact', context, outcome);
  }

  @Post(':activityId/deactivate')
  @HttpCode(200)
  @ReadsSession()
  @RequiresStepUp('catalog.business-activity.retire')
  @ApiOperation({
    summary: 'Deactivate a business activity, moving its sellers',
    description:
      'Needs catalog.business-activity.edit and a fresh two-step proof of this admin for ' +
      'catalog.business-activity.retire. Sellers with it as their main activity get ' +
      '`replacementActivityId` (an active activity; required then); every seller that carries it ' +
      'loses it, with a change-log row carrying `reason`.',
  })
  @ApiParam(ACTIVITY_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: BusinessActivityDeactivateRequest })
  @ApiOkResponse({ type: BusinessActivityRetiredBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or second-factor.required',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'business-activity.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'conflict.stale or business-activity.already-inactive',
  })
  async deactivate(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('activityId') activityId: string,
    @Body() body: unknown,
  ): Promise<BusinessActivityRetiredBody> {
    const input = closedBody(request, body, ['version', 'reason'], ['replacementActivityId']);
    let outcome: BusinessActivityRetiredBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.deactivateActivity.execute(context, { ...input, activityId });
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as BusinessActivityRetiredBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.business-activity-deactivate', context, outcome);
  }

  @Post(':activityId/activate')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Activate a business activity',
    description: 'Needs catalog.business-activity.edit. No seller moves.',
  })
  @ApiParam(ACTIVITY_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: BusinessActivityVersionRequest })
  @ApiOkResponse({ type: BusinessActivityWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'business-activity.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'conflict.stale or business-activity.already-active',
  })
  async activate(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('activityId') activityId: string,
    @Body() body: unknown,
  ): Promise<BusinessActivityWrapBody> {
    const input = closedBody(request, body, ['version'], []);
    let outcome: BusinessActivityWrapBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.activateActivity.execute(context, { ...input, activityId });
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as BusinessActivityWrapBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.business-activity-activate', context, outcome);
  }

  @Delete(':activityId')
  @HttpCode(200)
  @ReadsSession()
  @RequiresStepUp('catalog.business-activity.retire')
  @ApiOperation({
    summary: 'Delete an unused business activity',
    description:
      'Needs catalog.business-activity.edit and a fresh two-step proof of this admin for ' +
      'catalog.business-activity.retire. Refused while a seller carries it ' +
      '(409 business-activity.in-use): deactivate it instead.',
  })
  @ApiParam(ACTIVITY_PARAM)
  @ApiHeader(CSRF)
  @ApiOkResponse({ type: BusinessActivityDeletedBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, request.csrf or second-factor.required',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'business-activity.not-found' })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'business-activity.in-use' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async remove(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('activityId') activityId: string,
  ): Promise<BusinessActivityDeletedBody> {
    const result = await this.deleteActivity.execute(context, { activityId });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as BusinessActivityDeletedBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.business-activity-delete', context, outcome);
  }

  private async bulk(
    action: 'activate' | 'deactivate' | 'delete',
    context: CallContext,
    request: Request,
    response: Response,
    body: unknown,
  ): Promise<BusinessActivityBulkBody> {
    const input = closedBody(request, body, ['ids'], ['replacementActivityId', 'reason']);
    let outcome: BusinessActivityBulkBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.bulkActivities.execute(context, { ...input, action });
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as BusinessActivityBulkBody)
        : refusal(result.error, response, context);
    }
    return this.settle(`catalog.business-activity-bulk-${action}`, context, outcome);
  }

  @Get(':activityId')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Read a business activity',
    description: 'Needs catalog.business-activity.read.',
  })
  @ApiParam(ACTIVITY_PARAM)
  @ApiOkResponse({ type: BusinessActivityWrapBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'business-activity.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async get(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('activityId') activityId: string,
  ): Promise<BusinessActivityWrapBody> {
    const result = await this.getActivity.execute(context, { activityId });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as BusinessActivityWrapBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.business-activity-get', context, outcome);
  }

  @Post()
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({
    summary: 'Create a business activity',
    description:
      'Needs catalog.business-activity.edit. Active at once. The default-locale name is required; ' +
      'a name or description that asserts a certification is refused ' +
      '(business-activity.claim-word, details.fields).',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: BusinessActivityCreateRequest })
  @ApiCreatedResponse({ type: BusinessActivityWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'business-activity.code-taken or business-activity.name-taken',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiUnprocessableEntityResponse({
    type: ApiErrorBody,
    description: 'business-activity.claim-word (details.fields)',
  })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async create(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<BusinessActivityWrapBody> {
    const input = closedBody(request, body, ['names'], CONTENT_KEYS);
    let outcome: BusinessActivityWrapBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.createActivity.execute(context, input);
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as BusinessActivityWrapBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.business-activity-create', context, outcome);
  }

  @Put(':activityId')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Replace the content of a business activity',
    description:
      'Needs catalog.business-activity.edit. The whole content and the version the admin saw: a ' +
      'field left out is cleared (status and reviewChecklist left out are unchanged). The code ' +
      'never changes. A reviewChecklist item keeps its id when it names an item the activity ' +
      'has; any other item gets a new id.',
  })
  @ApiParam(ACTIVITY_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: BusinessActivityEditRequest })
  @ApiOkResponse({ type: BusinessActivityWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'business-activity.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'conflict.stale or business-activity.name-taken',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiUnprocessableEntityResponse({
    type: ApiErrorBody,
    description: 'business-activity.claim-word (details.fields)',
  })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async edit(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('activityId') activityId: string,
    @Body() body: unknown,
  ): Promise<BusinessActivityWrapBody> {
    const input = closedBody(
      request,
      body,
      ['version', 'names'],
      [...CONTENT_KEYS.filter((k) => k !== 'code'), 'status'],
    );
    let outcome: BusinessActivityWrapBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.editActivity.execute(context, { ...input, activityId });
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as BusinessActivityWrapBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.business-activity-edit', context, outcome);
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
