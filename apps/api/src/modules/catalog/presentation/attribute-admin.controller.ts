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
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiUnprocessableEntityResponse,
  ApiUnsupportedMediaTypeResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ATTRIBUTE_DATA_TYPES } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { MissingDetailsEmailSellers } from '../application/use-cases/missing-details-email-sellers.use-case';
import { ProductsMissingDetailsList } from '../application/use-cases/products-missing-details-list.use-case';
import { ProductsMissingDetailsExport } from '../application/use-cases/products-missing-details-export.use-case';
import { writeChunks } from './write-chunks';
import { CategoryAttributeLinksGet } from '../application/use-cases/category-attribute-links-get.use-case';
import { CategoryAttributeLinksSet } from '../application/use-cases/category-attribute-links-set.use-case';
import { AttributeAdminGet } from '../application/use-cases/attribute-admin-get.use-case';
import { AttributeChangeExport } from '../application/use-cases/attribute-change-export.use-case';
import { AttributeChangeList } from '../application/use-cases/attribute-change-list.use-case';
import { AttributeRevisionChanges } from '../application/use-cases/attribute-revision-changes.use-case';
import { AttributeRevisionList } from '../application/use-cases/attribute-revision-list.use-case';
import { AttributeAdminList } from '../application/use-cases/attribute-admin-list.use-case';
import { FeatureSetAdminGet } from '../application/use-cases/feature-set-admin-get.use-case';
import { FeatureSetAdminList } from '../application/use-cases/feature-set-admin-list.use-case';
import { FeatureSetCreate } from '../application/use-cases/feature-set-create.use-case';
import { FeatureSetEdit } from '../application/use-cases/feature-set-edit.use-case';
import { AttributeDefinitionCreate } from '../application/use-cases/attribute-definition-create.use-case';
import { AttributeDefinitionEdit } from '../application/use-cases/attribute-definition-edit.use-case';
import { AttributeDefinitionDiscard } from '../application/use-cases/attribute-definition-discard.use-case';
import { AttributeDefinitionPublish } from '../application/use-cases/attribute-definition-publish.use-case';
import {
  AttributeChangeListBody,
  AttributeDetailBody,
  AttributeListBody,
  AttributeRevisionChangesBody,
  AttributeRevisionListBody,
  FeatureSetDetailBody,
  FeatureSetListBody,
  AttributeCreateRequest,
  AttributeEditRequest,
  AttributeEditWrapBody,
  AttributeVersionRequest,
  AttributeVersionNoteRequest,
  AttributeWriteWrapBody,
  FeatureSetCreateRequest,
  FeatureSetEditRequest,
  FeatureSetWriteWrapBody,
  CategoryLinksBody,
  MissingDetailsListBody,
  MissingDetailsEmailBody,
  MissingDetailsEmailRequest,
  CategoryLinksSetRequest,
  CategoryLinksSetWrapBody,
} from './attribute-admin.dto';
import { closedBody, numericQuery, pageQuery, refusalWith, type Refusal } from './http-answers';
import { answered } from './http-answers';
import { CatalogueProposalBody } from './category-admin.dto';
import { ApiErrorBody } from './platform-product.dto';

/**
 * The HTTP status of each refusal of the admin attribute routes (attributes plan, packages A1 and
 * A2). A malformed query or body is 400; an unknown or malformed id is 404; a taken code, a stale
 * version or a state that refuses the change is 409; content the rules refuse (a claim word, a
 * locale the claim check cannot read, a missing default name) is 422; a missing dependency or an
 * unreadable claim vocabulary is 503 (the save is refused, never let through).
 */
export const ATTRIBUTE_ADMIN_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'attribute-definition.code-invalid': 400,
  'attribute-definition.data-type-invalid': 400,
  'attribute-definition.locale-invalid': 400,
  'attribute.not-found': 404,
  'revision.not-found': 404,
  'feature-set.not-found': 404,
  'category.not-found': 404,
  'category.not-active': 409,
  'category-links.feature-set-unknown': 422,
  'category-links.feature-set-not-active': 422,
  'category-links.stale': 409,
  'category-links.filter-unknown': 422,
  'category-links.filter-not-filterable': 422,
  'category-links.filter-invalid': 422,
  'category-links.filter-repeated': 422,
  'category-links.too-many-filters': 422,
  'feature-set.code-taken': 409,
  'feature-set.stale': 409,
  'feature-set.material-removal-needs-request': 409,
  'feature-set.attribute-unknown': 422,
  'feature-set.attribute-not-active': 422,
  'feature-set.too-many-variant-attributes': 422,
  'attribute-family.code-invalid': 400,
  'attribute-family.group-invalid': 400,
  'attribute-family.locale-invalid': 400,
  'attribute-family.archived': 409,
  'attribute-family.group-repeated': 422,
  'attribute-family.attribute-invalid': 422,
  'attribute-family.attribute-repeated': 422,
  'attribute-family.default-name-required': 422,
  'attribute-family.text-invalid': 422,
  'attribute-family.too-many': 422,
  'attribute-family.level-invalid': 422,
  'attribute-family.core-invalid': 422,
  'attribute-family.attribute-retired': 422,
  'attribute-family.food-facts-invalid': 422,
  'attribute.code-taken': 409,
  'attribute.stale': 409,
  'attribute-definition.archived': 409,
  'attribute-definition.system-locked': 409,
  'attribute-definition.not-draft': 409,
  'attribute-definition.option-removed': 409,
  'attribute-definition.variant-locked': 409,
  'attribute-definition.material-relaxation-required': 409,
  'attribute-definition.measure-locked': 409,
  'attribute.claim-word': 422,
  'attribute.locale-uncheckable': 422,
  'attribute-definition.name-required': 422,
  'attribute-definition.text-invalid': 422,
  'attribute-definition.bounds-invalid': 422,
  'attribute-definition.measure-invalid': 422,
  'attribute-definition.options-required': 422,
  'attribute-definition.options-not-allowed': 422,
  'attribute-definition.option-invalid': 422,
  'attribute-definition.option-repeated': 422,
  'attribute-definition.variant-option-needs-select': 422,
  'attribute-definition.options-too-many': 422,
  'attribute-definition.help-invalid': 422,
  'attribute-definition.note-invalid': 422,
  'attribute-definition.position-invalid': 422,
  'attribute-definition.default-name-required': 422,
  'attribute-definition.default-label-required': 422,
  'attribute-definition.active-option-required': 422,
  'access.unavailable': 503,
  'batch.too-large': 413,
  'missing-details-email.unconfigured': 503,
  'claim-text.check-unavailable': 503,
});

const refusal = (error: Refusal, response: Response, context?: CallContext): HttpException =>
  refusalWith(
    ATTRIBUTE_ADMIN_STATUS,
    error,
    response,
    context,
    'catalog.attribute-admin-unmapped-refusal',
  );

const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';
const NEEDS = 'Needs catalog.attribute.view.';
const EDITS = 'Needs catalog.attribute.edit (protected); refused in an acting-as session.';
const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ATTRIBUTE_PARAM = { name: 'attributeId', description: 'The attribute. A UUID v7.' };
const WRITE_422 =
  'attribute.claim-word or attribute.locale-uncheckable (details.fields), or a content rule ' +
  '(attribute-definition.*, details.fields where it names a locale or a value)';

const FEATURE_SET_422 =
  'attribute.claim-word or attribute.locale-uncheckable (details.fields), feature-set.attribute-* ' +
  '(details.fields), feature-set.too-many-variant-attributes or a content rule ' +
  '(attribute-family.*, details.fields where it names a field)';

/** The content of an attribute a write may send (the use case reads and checks each one). */
const CONTENT_KEYS = [
  'names',
  'material',
  'isVariantOption',
  'bounds',
  'options',
  'helpText',
  'showOnProductPage',
  'searchable',
  'canBeFilter',
  'internalNote',
  'position',
] as const;
const CREATE_OPTIONAL = ['code', 'localizable', 'note', ...CONTENT_KEYS] as const;

/**
 * The attributes and feature sets (attribute families) of the request's Market over HTTP: the
 * reads of package A1 (the list with its filters, one attribute with its values, uses and history,
 * and the feature sets) and the attribute editor of package A2 (create a draft, save, publish,
 * discard). Every route reads the admin session of the request's Market (`@ReadsSession`); reads
 * answer `no-store`, writes need the CSRF token, JSON and closed bodies. Thin adapters: each route
 * calls one use case through its gate, which checks `catalog.attribute.view` (reads) or
 * `catalog.attribute.edit` (writes), and maps the answer to the error format
 * `{ statusCode, code, details? }`. Every route logs its outcome code with the correlation id;
 * never a body or a text.
 */
@ApiTags('catalog')
@RoutePopulation('admin')
@Controller('catalog/admin')
export class AttributeAdminController {
  readonly #logger = new Logger('AttributeAdminController');

  constructor(
    private readonly listAttributes: AttributeAdminList,
    private readonly getAttribute: AttributeAdminGet,
    private readonly listRevisions: AttributeRevisionList,
    private readonly revisionChanges: AttributeRevisionChanges,
    private readonly listChanges: AttributeChangeList,
    private readonly exportChanges: AttributeChangeExport,
    private readonly listFeatureSets: FeatureSetAdminList,
    private readonly getFeatureSet: FeatureSetAdminGet,
    private readonly createAttribute: AttributeDefinitionCreate,
    private readonly editAttribute: AttributeDefinitionEdit,
    private readonly publishAttribute: AttributeDefinitionPublish,
    private readonly discardAttribute: AttributeDefinitionDiscard,
    private readonly createFeatureSet: FeatureSetCreate,
    private readonly editFeatureSet: FeatureSetEdit,
    private readonly getCategoryLinks: CategoryAttributeLinksGet,
    private readonly setCategoryLinks: CategoryAttributeLinksSet,
    private readonly listMissingDetails: ProductsMissingDetailsList,
    private readonly emailMissingDetails: MissingDetailsEmailSellers,
    private readonly exportMissingDetails: ProductsMissingDetailsExport,
  ) {}

  @Post('attributes')
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({
    summary: 'Create an attribute as a draft',
    description:
      `${EDITS} Sellers and buyers see nothing until it is published. The default-locale name ` +
      'is required; every name, help text and value label passes the claim-word check, and a ' +
      'language the check cannot read is refused. It is reviewed after in Admin Inbox › System ' +
      'requests (area catalogue): where the Market reviews it, `note` is required and `request` ' +
      'names the review; a rejected create discards the draft (a published one stays).',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: AttributeCreateRequest })
  @ApiCreatedResponse({ type: AttributeWriteWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'attribute.code-taken' })
  @ApiUnprocessableEntityResponse({ type: ApiErrorBody, description: WRITE_422 })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'access.unavailable or claim-text.check-unavailable',
  })
  async create(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<AttributeWriteWrapBody> {
    const input = closedBody(request, body, ['dataType', 'names'], CREATE_OPTIONAL);
    let outcome: AttributeWriteWrapBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.createAttribute.execute(context, input);
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as AttributeWriteWrapBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.attribute-definition-create', context, outcome);
  }

  @Put('attributes/:attributeId')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Save an attribute',
    description:
      `${EDITS} The whole content and the version the admin saw (a later one is ` +
      'attribute.stale: reload). Saved as the next revision. Values are added, renamed, ' +
      'reordered or deactivated, never removed. Once published, the variant flag is fixed and ' +
      'clearing material needs the two-person request. It goes live at once and is reviewed after ' +
      'in Admin Inbox › System requests (area catalogue, on by default): where the Market ' +
      'reviews it, `note` (1 to 500 characters) is required (400 on note otherwise) and ' +
      '`request` names the review the save opened. A rejected edit is restored; a value the edit ' +
      'added stays in the list, switched off.',
  })
  @ApiParam(ATTRIBUTE_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: AttributeEditRequest })
  @ApiOkResponse({ type: AttributeEditWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'attribute.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'attribute.stale, attribute-definition.archived, .option-removed (details.fields), ' +
      '.variant-locked or .material-relaxation-required',
  })
  @ApiUnprocessableEntityResponse({ type: ApiErrorBody, description: WRITE_422 })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'access.unavailable or claim-text.check-unavailable',
  })
  async edit(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('attributeId') attributeId: string,
    @Body() body: unknown,
  ): Promise<AttributeEditWrapBody> {
    const input = closedBody(request, body, ['version', 'names'], [...CONTENT_KEYS, 'note']);
    let outcome: AttributeEditWrapBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.editAttribute.execute(context, { ...input, attributeId });
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as AttributeEditWrapBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.attribute-definition-edit', context, outcome);
  }

  @Post('attributes/:attributeId/publish')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Publish a draft attribute',
    description:
      `${EDITS} Needs the default-locale name, and for a select type an active value labelled ` +
      'in the default locale. Other languages may still be missing.',
  })
  @ApiParam(ATTRIBUTE_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: AttributeVersionRequest })
  @ApiOkResponse({ type: AttributeWriteWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'attribute.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'attribute.stale or attribute-definition.not-draft',
  })
  @ApiUnprocessableEntityResponse({
    type: ApiErrorBody,
    description:
      'attribute-definition.default-name-required, .default-label-required (details.fields) ' +
      'or .active-option-required; attribute.claim-word or .locale-uncheckable (details.fields): ' +
      'the claim check runs again on publish',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'access.unavailable or claim-text.check-unavailable',
  })
  async publish(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('attributeId') attributeId: string,
    @Body() body: unknown,
  ): Promise<AttributeWriteWrapBody> {
    return this.statusChange('catalog.attribute-definition-publish', this.publishAttribute, {
      context,
      request,
      response,
      attributeId,
      body,
    });
  }

  @Post('attributes/:attributeId/discard')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Discard a draft attribute',
    description:
      `${EDITS} Only a draft that was never published. It is archived, never deleted: its ` +
      'code stays taken and its history readable. Where the Market reviews area catalogue ' +
      "(Admin Inbox › System requests) it waits for a second admin's approval: `note` is " +
      'required and the answer is 202 `{request: {id, number}}` with nothing changed.',
  })
  @ApiParam(ATTRIBUTE_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: AttributeVersionNoteRequest })
  @ApiAcceptedResponse({ type: CatalogueProposalBody })
  @ApiOkResponse({ type: AttributeWriteWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'attribute.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'attribute.stale or attribute-definition.not-draft',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async discard(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('attributeId') attributeId: string,
    @Body() body: unknown,
  ): Promise<AttributeWriteWrapBody> {
    return this.statusChange(
      'catalog.attribute-definition-discard',
      this.discardAttribute,
      {
        context,
        request,
        response,
        attributeId,
        body,
      },
      ['note'],
    );
  }

  private async statusChange(
    msg: string,
    useCase: AttributeDefinitionPublish | AttributeDefinitionDiscard,
    call: {
      readonly context: CallContext;
      readonly request: Request;
      readonly response: Response;
      readonly attributeId: string;
      readonly body: unknown;
    },
    optional: readonly string[] = [],
  ): Promise<AttributeWriteWrapBody> {
    const { context, request, response, attributeId, body } = call;
    const input = closedBody(request, body, ['version'], optional);
    let outcome: AttributeWriteWrapBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await useCase.execute(context, { ...input, attributeId });
      outcome = result.ok
        ? answered<AttributeWriteWrapBody>(response, result.value)
        : refusal(result.error, response, context);
    }
    return this.settle(msg, context, outcome);
  }

  @Get('attributes')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'List attributes',
    description:
      `${NEEDS} By code by default, each row with its \`actions\`. \`sort\` is code, name, type ` +
      'or status with `direction`; paged by `page` and `pageSize` (1 to 100, default 25) in the ' +
      'mode `paging` names (pages or prev-next). `search` matches the code or a name in any ' +
      'locale; `type`, `status`, `usedIn` (a feature set id) and `missing` (a Market locale) ' +
      'filter. The older keyset read (`afterId` from `nextAfterId`, `limit` 1 to 50) still works ' +
      'and cannot be mixed with the page keys.',
  })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'type', required: false, enum: ATTRIBUTE_DATA_TYPES })
  @ApiQuery({ name: 'status', required: false, enum: ['draft', 'active', 'archived'] })
  @ApiQuery({ name: 'usedIn', required: false, description: 'A feature set id.' })
  @ApiQuery({ name: 'missing', required: false, description: 'A locale of the Market.' })
  @ApiQuery({ name: 'sort', required: false, enum: ['code', 'name', 'type', 'status'] })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiQuery({ name: 'afterId', required: false, deprecated: true })
  @ApiQuery({ name: 'limit', required: false, deprecated: true })
  @ApiOkResponse({ type: AttributeListBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async list(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<AttributeListBody> {
    const result = await this.listAttributes.execute(context, numericQuery(pageQuery(query)));
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as AttributeListBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.attribute-admin-list', context, outcome);
  }

  @Get('attributes/:attributeId')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Read an attribute',
    description:
      `${NEEDS} The current revision, the values with their product counts, the feature sets ` +
      'and groups that use it, and the newest 100 revisions with their field-by-field changes.',
  })
  @ApiParam({ name: 'attributeId', description: 'The attribute. A UUID v7.' })
  @ApiOkResponse({ type: AttributeDetailBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'attribute.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async read(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('attributeId') attributeId: string,
  ): Promise<AttributeDetailBody> {
    const result = await this.getAttribute.execute(context, { attributeId });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as AttributeDetailBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.attribute-admin-get', context, outcome);
  }

  @Get('attributes/:attributeId/revisions')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'List the revisions of an attribute',
    description:
      `${NEEDS} Newest first, each with who, when, its source (seed or admin), a summary of ` +
      'counts per group and whether it is a bulk change (more than 20 changes). Keyset paged: ' +
      '`after` is the `next` of the last page, `limit` 1 to 50 (default 20); `bulkOnly=true` ' +
      'keeps only bulk changes. The author is an admin display name for any admin, never an ' +
      'address.',
  })
  @ApiParam(ATTRIBUTE_PARAM)
  @ApiQuery({ name: 'after', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'bulkOnly', required: false })
  @ApiOkResponse({ type: AttributeRevisionListBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'attribute.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async revisions(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('attributeId') attributeId: string,
    @Query() query: Record<string, unknown>,
  ): Promise<AttributeRevisionListBody> {
    const result = await this.listRevisions.execute(context, { ...query, attributeId });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as AttributeRevisionListBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.attribute-revision-list', context, outcome);
  }

  @Get('attributes/:attributeId/revisions/:revisionNo/changes')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'List the changes of one revision',
    description:
      `${NEEDS} In display order (settings, values added, removed, changed, translations); ` +
      '`group` keeps one group, `q` searches what the row shows, `after` is the offset of the ' +
      'next page, `limit` 1 to 200 (default 50). Read when a card opens or for "Show all".',
  })
  @ApiParam(ATTRIBUTE_PARAM)
  @ApiParam({ name: 'revisionNo', description: 'The revision number, from 1.' })
  @ApiQuery({ name: 'group', required: false })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'after', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ type: AttributeRevisionChangesBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({
    type: ApiErrorBody,
    description: 'attribute.not-found or revision.not-found',
  })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async revisionChangeList(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('attributeId') attributeId: string,
    @Param('revisionNo') revisionNo: string,
    @Query() query: Record<string, unknown>,
  ): Promise<AttributeRevisionChangesBody> {
    const result = await this.revisionChanges.execute(context, {
      ...query,
      attributeId,
      revisionNo,
    });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as AttributeRevisionChangesBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.attribute-revision-changes', context, outcome);
  }

  @Get('attributes/:attributeId/changes')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'List the changes of every revision of an attribute',
    description:
      `${NEEDS} One row per change, newest revision first (the Changes view). Filters: ` +
      '`group`, `q`, `revision`, `from` and `to` (YYYY-MM-DD, UTC). The list query contract: ' +
      '`sort` (revision), `direction`, `page`, `pageSize` (1 to 200, default 25) and `paging` ' +
      '(`pages` with a total, `prev-next` without). More than 10,000 matching changes are ' +
      'refused (validation.failed on `q`): narrow the filter.',
  })
  @ApiParam(ATTRIBUTE_PARAM)
  @ApiQuery({ name: 'group', required: false })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'revision', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'sort', required: false })
  @ApiQuery({ name: 'direction', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiQuery({ name: 'paging', required: false })
  @ApiOkResponse({ type: AttributeChangeListBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'attribute.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async changes(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('attributeId') attributeId: string,
    @Query() query: Record<string, unknown>,
  ): Promise<AttributeChangeListBody> {
    const result = await this.listChanges.execute(context, {
      ...numericQuery(query),
      attributeId,
    });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as AttributeChangeListBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.attribute-change-list', context, outcome);
  }

  @Get('attributes/:attributeId/changes/export')
  @ReadsSession()
  @ApiOperation({
    summary: 'Export the changes of an attribute as a file',
    description:
      `${NEEDS} The rows of the Changes view for the same filter, newest revision first, as ` +
      '`format` csv (the default) or xlsx. More than 20,000 rows are refused whole as ' +
      'batch.too-large, never cut. CSV: a text cell that starts with = + - @ is written with a ' +
      'leading quote. XLSX: every cell is a string value, never a formula. An attachment.',
  })
  @ApiParam(ATTRIBUTE_PARAM)
  @ApiQuery({ name: 'format', required: false, enum: ['csv', 'xlsx'] })
  @ApiQuery({ name: 'group', required: false })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'revision', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiOkResponse({
    description:
      'text/csv; charset=utf-8 (attribute-changes-<date>.csv) or ' +
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet (.xlsx), as an attachment',
  })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'attribute.not-found' })
  @ApiPayloadTooLargeResponse({ type: ApiErrorBody, description: 'batch.too-large' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async changesExport(
    @Call() context: CallContext,
    @Res() response: Response,
    @Param('attributeId') attributeId: string,
    @Query() query: Record<string, unknown>,
  ): Promise<void> {
    const result = await this.exportChanges.execute(context, { ...query, attributeId });
    if (!result.ok) {
      const error = refusal(result.error, response, context);
      response
        .status(error.getStatus())
        .setHeader('Cache-Control', 'no-store')
        .json(error.getResponse());
      return;
    }
    const { filename, contentType, chunks } = result.value;
    response.status(200);
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await writeChunks(response, chunks);
    } catch {
      response.destroy();
    }
  }

  @Get('feature-sets')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'List feature sets',
    description: `${NEEDS} Every feature set (attribute family) of the Market, by code, with counts.`,
  })
  @ApiOkResponse({ type: FeatureSetListBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async featureSets(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<FeatureSetListBody> {
    const result = await this.listFeatureSets.execute(context, query as Record<string, never>);
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as FeatureSetListBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.feature-set-admin-list', context, outcome);
  }

  @Get('feature-sets/:featureSetId')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Read a feature set',
    description: `${NEEDS} The groups in order, each attribute with its required and variant flags.`,
  })
  @ApiParam({ name: 'featureSetId', description: 'The feature set. A UUID v7.' })
  @ApiOkResponse({ type: FeatureSetDetailBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'feature-set.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async featureSet(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('featureSetId') featureSetId: string,
  ): Promise<FeatureSetDetailBody> {
    const result = await this.getFeatureSet.execute(context, { featureSetId });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as FeatureSetDetailBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.feature-set-admin-get', context, outcome);
  }

  @Post('feature-sets')
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({
    summary: 'Create a feature set',
    description:
      `${EDITS} Names per language, the groups in order (the Core group first) and in each ` +
      'group the attributes in order with a level (required, recommended or optional). Every ' +
      'attribute must be active. Every name passes the claim-word check. A feature set cannot be ' +
      'deleted, so where the Market reviews area catalogue (Admin Inbox › System requests) the ' +
      "create waits for a second admin's approval: `note` (1 to 500 characters) is required, " +
      'the content must fit a request (at most 100 attributes; else 400 too-large-for-review), ' +
      'and the answer is 202 `{request: {id, number}}` with nothing created.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: FeatureSetCreateRequest })
  @ApiAcceptedResponse({ type: CatalogueProposalBody })
  @ApiCreatedResponse({ type: FeatureSetWriteWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'feature-set.code-taken' })
  @ApiUnprocessableEntityResponse({ type: ApiErrorBody, description: FEATURE_SET_422 })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'access.unavailable or claim-text.check-unavailable',
  })
  async createSet(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<FeatureSetWriteWrapBody> {
    const input = closedBody(request, body, ['names', 'groups'], ['code', 'note']);
    let outcome: FeatureSetWriteWrapBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.createFeatureSet.execute(context, input);
      outcome = result.ok
        ? answered<FeatureSetWriteWrapBody>(response, result.value)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.feature-set-create', context, outcome);
  }

  @Put('feature-sets/:featureSetId')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Save a feature set',
    description:
      `${EDITS} The whole content and the version the admin saw (a later one is ` +
      'feature-set.stale: reload). Saved as the next revision. Removing a material attribute ' +
      'needs the two-person request. Products already live keep selling; their next submit ' +
      'asks for what is now required.',
  })
  @ApiParam({ name: 'featureSetId', description: 'The feature set. A UUID v7.' })
  @ApiHeader(CSRF)
  @ApiBody({ type: FeatureSetEditRequest })
  @ApiOkResponse({ type: FeatureSetWriteWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'feature-set.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'feature-set.stale, attribute-family.archived or ' +
      'feature-set.material-removal-needs-request (details.fields)',
  })
  @ApiUnprocessableEntityResponse({ type: ApiErrorBody, description: FEATURE_SET_422 })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'access.unavailable or claim-text.check-unavailable',
  })
  async editSet(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('featureSetId') featureSetId: string,
    @Body() body: unknown,
  ): Promise<FeatureSetWriteWrapBody> {
    const input = closedBody(request, body, ['version', 'names', 'groups'], []);
    let outcome: FeatureSetWriteWrapBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.editFeatureSet.execute(context, { ...input, featureSetId });
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as FeatureSetWriteWrapBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.feature-set-edit', context, outcome);
  }

  @Get('reports/products-missing-details')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Products missing required details',
    description:
      `${NEEDS} Published products whose values leave a required attribute of their feature set ` +
      'empty (the feature set gained it after approval, or its category now holds another one). They stay on sale; the seller is ' +
      'refused at the next submit until the field is filled. A page read (`page`, `pageSize` 1 to ' +
      '100 default 50, `sort` code, name, family or missing, `direction`, `paging`, `q` in the ' +
      'product code and name) judges the published products up to 10,000 and gives `total` ' +
      '(null in prev-next mode); `complete: false` says the cap was hit and `total` is partial. ' +
      'The older keyset read (`afterId`, `limit`) reads at most 2000 products a call: follow ' +
      '`nextAfterId` until it is null; it starts only when `afterId` or `limit` is sent, so a call with no ' +
      'keys is a page read. It cannot be mixed with the page keys. When `complete` is false the ' +
      'order and `total` cover only the first 10,000 products by id.',
  })
  @ApiQuery({ name: 'sellerId', required: false })
  @ApiQuery({ name: 'familyCode', required: false, description: 'A feature set code.' })
  @ApiQuery({
    name: 'details',
    required: false,
    enum: ['required', 'food'],
    description:
      'required (default): what a next submit asks for. food: the food data gaps of food ' +
      'products (food.allergens-incomplete, food.nutrition-missing), which never hold back a submit.',
  })
  @ApiQuery({ name: 'q', required: false, description: 'Search in the product code and name.' })
  @ApiQuery({ name: 'sort', required: false, enum: ['code', 'name', 'family', 'missing'] })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'page', required: false, description: 'Page number, 1 to 100.' })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100, default 50.' })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiQuery({ name: 'afterId', required: false })
  @ApiQuery({
    name: 'limit',
    required: false,
    schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
  })
  @ApiOkResponse({ type: MissingDetailsListBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async missingDetails(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<MissingDetailsListBody> {
    const result = await this.listMissingDetails.execute(context, numericQuery(pageQuery(query)));
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as MissingDetailsListBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.products-missing-details-list', context, outcome);
  }

  @Get('reports/products-missing-details/export')
  @ReadsSession()
  @ApiOperation({
    summary: 'Export the products missing required details as a file',
    description:
      `${NEEDS} The rows of the Missing details list for the same filter (\`sellerId\`, ` +
      '`familyCode`, `details`, `q`) in the same order (`sort` code, name, family or missing, `direction`). ' +
      '`format` is csv (the default) or xlsx, with the same columns: product_code, name, seller_id, ' +
      'feature_set, missing_count, missing. It judges the published products up to 10,000; when the ' +
      'Market is larger the file would be partial, so it is refused whole as batch.too-large. The ' +
      'file is an attachment. CSV: a text cell that starts with = + - @ is written with a leading ' +
      'quote. XLSX: every cell is a string value, never a formula.',
  })
  @ApiQuery({ name: 'format', required: false, enum: ['csv', 'xlsx'] })
  @ApiQuery({ name: 'sellerId', required: false })
  @ApiQuery({ name: 'familyCode', required: false })
  @ApiQuery({
    name: 'details',
    required: false,
    enum: ['required', 'food'],
    description:
      'required (default): what a next submit asks for. food: the food data gaps of food ' +
      'products (food.allergens-incomplete, food.nutrition-missing), which never hold back a submit.',
  })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'sort', required: false, enum: ['code', 'name', 'family', 'missing'] })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiOkResponse({
    description:
      'text/csv; charset=utf-8 (products-missing-details-<date>.csv) or ' +
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet (.xlsx), as an attachment',
  })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiPayloadTooLargeResponse({ type: ApiErrorBody, description: 'batch.too-large' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async missingDetailsExport(
    @Call() context: CallContext,
    @Res() response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<void> {
    const result = await this.exportMissingDetails.execute(context, { ...query });
    if (!result.ok) {
      const error = refusal(result.error, response, context);
      this.#logger.log({
        msg: 'catalog.products-missing-details-export',
        outcome: (error.getResponse() as { code: string }).code,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response
        .status(error.getStatus())
        .setHeader('Cache-Control', 'no-store')
        .json(error.getResponse());
      return;
    }
    const { filename, contentType, chunks } = result.value;
    response.status(200);
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await writeChunks(response, chunks);
      this.#logger.log({
        msg: 'catalog.products-missing-details-export',
        outcome: 'ok',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
    } catch {
      this.#logger.warn({
        msg: 'catalog.products-missing-details-export',
        outcome: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
    }
  }

  @Post('reports/products-missing-details/email-sellers')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Email sellers about missing details',
    description:
      `${EDITS} Asks the sellers of the picked products to fill in the required details. The ` +
      'products are judged again on the server: only a published seller product that still ' +
      "lacks a detail counts. One English mail goes to each seller, listing only that seller's " +
      'picked products, at most once in 7 days per seller and product; the mail is sent within ' +
      'a minute by a job. `dryRun: true` only reports who would be emailed. Recorded in the ' +
      'audit log, ids and counts only.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: MissingDetailsEmailRequest })
  @ApiOkResponse({ type: MissingDetailsEmailBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'access.unavailable or missing-details-email.unconfigured',
  })
  async emailSellers(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<MissingDetailsEmailBody> {
    const input = closedBody(request, body, ['productIds'], ['dryRun']);
    let outcome: MissingDetailsEmailBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.emailMissingDetails.execute(context, input);
      outcome = result.ok
        ? (JSON.parse(JSON.stringify(result.value)) as MissingDetailsEmailBody)
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.missing-details-email-sellers', context, outcome);
  }

  @Get('categories/:categoryId/attribute-links')
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Read the attribute links of a category',
    description:
      `${NEEDS} What the category holds itself (feature set and filters, with the version to ` +
      'save against) and what it ends up with after inheritance.',
  })
  @ApiParam({ name: 'categoryId', description: 'The category. A UUID v7.' })
  @ApiOkResponse({ type: CategoryLinksBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async categoryLinks(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
  ): Promise<CategoryLinksBody> {
    const result = await this.getCategoryLinks.execute(context, { categoryId });
    const outcome = result.ok
      ? (JSON.parse(JSON.stringify(result.value)) as CategoryLinksBody)
      : refusal(result.error, response, context);
    return this.settle('catalog.category-attribute-links-get', context, outcome);
  }

  @Put('categories/:categoryId/attribute-links')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Set the attribute links of a category',
    description:
      `${EDITS} The feature set the category holds (null: it takes its parent's) and the ` +
      'filterable attributes in order. Send the version read before (omit it for the first ' +
      'save); a later one is category-links.stale. Children inherit what is set here. It goes ' +
      'live at once and is reviewed after in Admin Inbox › System requests (area catalogue, on by ' +
      'default): where the Market reviews it, `note` (1 to 500 characters) is required (400 on ' +
      'note otherwise) and `request` names the review the save opened. A rejected change is restored.',
  })
  @ApiParam({ name: 'categoryId', description: 'The category. A UUID v7.' })
  @ApiHeader(CSRF)
  @ApiBody({ type: CategoryLinksSetRequest })
  @ApiOkResponse({ type: CategoryLinksSetWrapBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'category.not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'category-links.stale or category.not-active',
  })
  @ApiUnprocessableEntityResponse({
    type: ApiErrorBody,
    description:
      'category-links.feature-set-*, category-links.filter-* or category-links.too-many-filters ' +
      '(details.fields)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async setLinks(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('categoryId') categoryId: string,
    @Body() body: unknown,
  ): Promise<CategoryLinksSetWrapBody> {
    const input = closedBody(request, body, ['featureSetId', 'filters'], ['version', 'note']);
    let outcome: CategoryLinksSetWrapBody | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.setCategoryLinks.execute(context, { ...input, categoryId });
      outcome = result.ok
        ? {
            links: JSON.parse(
              JSON.stringify({ ...result.value, request: undefined }),
            ) as CategoryLinksSetWrapBody['links'],
            request: result.value.request,
          }
        : refusal(result.error, response, context);
    }
    return this.settle('catalog.category-attribute-links-set', context, outcome);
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
