import { Body, Controller, Get, HttpCode, Logger, Post, Put, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { RequiresStepUp } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import { clientAddressFrom } from '../../../platform/http/client-address';
import { clientOriginOf } from '../../../platform/rate-limit/client-origin';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { FormDescriptorsRead } from '../application/use-cases/form-descriptors-read.use-case';
import { MyFileActivitiesRead } from '../application/use-cases/my-file-activities-read.use-case';
import { MyFileActivitiesSave } from '../application/use-cases/my-file-activities-save.use-case';
import { MyFileCheckSlug } from '../application/use-cases/my-file-check-slug.use-case';
import { MyFileDocumentsRead } from '../application/use-cases/my-file-documents-read.use-case';
import { MyFileConfirmRegisterName } from '../application/use-cases/my-file-confirm-register-name.use-case';
import { MyFileRead } from '../application/use-cases/my-file-read.use-case';
import { MyFileSaveAddress } from '../application/use-cases/my-file-save-address.use-case';
import { MyFileSaveIdentifier } from '../application/use-cases/my-file-save-identifier.use-case';
import { MyFileSaveSlug } from '../application/use-cases/my-file-save-slug.use-case';
import { MyFileSaveTaxRegistration } from '../application/use-cases/my-file-save-tax-registration.use-case';
import { MyFileValidateIdentifier } from '../application/use-cases/my-file-validate-identifier.use-case';
import { MyFileSaveGeneral } from '../application/use-cases/my-file-save-general.use-case';
import { MyFileSubmit } from '../application/use-cases/my-file-submit.use-case';
import { MyFileWithdraw } from '../application/use-cases/my-file-withdraw.use-case';
import { ownChangesRequestedBody } from './changes-requested.dto';
import { errorOf, fail, type MyFileError } from './my-file.answer';
import {
  parseActivitiesBody,
  parseAddressBody,
  parseGeneralBody,
  parseIdentifierCheckBody,
  parseConfirmRegisterNameBody,
  parseIdentifierSaveBody,
  parseEmptyBody,
  parseSlugBody,
  parseSlugSaveBody,
  parseSubmitBody,
  parseTaxRegistrationBody,
  type FieldProblem,
} from './my-file.body';
import {
  AddressSavedBody,
  CheckIdentifierRequest,
  CheckSlugRequest,
  ConfirmRegisterNameRequest,
  DraftSavedBody,
  FormDescriptorsBody,
  IdentifierCheckBody,
  IdentifierSavedBody,
  MyFileBody,
  MyFileDocumentsBody,
  RegisterNameConfirmedBody,
  SaveAddressRequest,
  SaveGeneralRequest,
  SaveIdentifierRequest,
  SaveSlugRequest,
  SaveTaxRegistrationRequest,
  SaveActivitiesRequest,
  ActivitiesSavedBody,
  MyActivitiesBody,
  SellersErrorBody,
  SlugCheckBody,
  SubmitRequest,
  SubmittedBody,
  WithdrawnBody,
} from './my-file.dto';

// Shape is checked before the gate: a malformed body answers 400 to any signed-in caller. That
// reveals only the published schema (OpenAPI); identity does the same.
const NO_STORE = 'no-store';

/**
 * The seller's own draft over HTTP (sellers design 6.2, 8.3; SEL-11, SEL-22; slice 2). Thin
 * adapters: the `CallContext` comes from `@Call()` and the seller session cookie of the request's
 * Market (`@RoutePopulation('seller')` with `@ReadsSession()`); the controller authenticates
 * only. An unsafe request also needs `Origin` on the Market's seller list and `Sec-Fetch-Site:
 * same-origin` (identity design 6.4). Who may do what is decided by each use case's gate
 * (permission `sellers.business-identity.edit`, allowed while the seller is not approved) and by
 * the ownership it derives from the actor: no route takes a seller id. Bodies are JSON only and closed; their shape is checked here, their meaning in the
 * domain. A request body is never logged (design 8.3), and a log line holds the outcome code,
 * the Market and the correlation id only.
 *
 * Every response that can carry business data (the draft, a save, a slug check) is
 * `Cache-Control: no-store`, errors included.
 */
@ApiTags('sellers')
@RoutePopulation('seller')
@ReadsSession()
@Controller('sellers/my-file')
export class MyFileController {
  readonly #logger = new Logger('MyFileController');

  constructor(
    private readonly myFileRead: MyFileRead,
    private readonly saveGeneral: MyFileSaveGeneral,
    private readonly readActivities: MyFileActivitiesRead,
    private readonly saveActivities: MyFileActivitiesSave,
    private readonly saveAddress: MyFileSaveAddress,
    private readonly saveSlug: MyFileSaveSlug,
    private readonly saveTaxRegistration: MyFileSaveTaxRegistration,
    private readonly checkSlug: MyFileCheckSlug,
    private readonly saveIdentifier: MyFileSaveIdentifier,
    private readonly confirmRegisterName: MyFileConfirmRegisterName,
    private readonly validateIdentifier: MyFileValidateIdentifier,
    private readonly formDescriptors: FormDescriptorsRead,
    private readonly readDocuments: MyFileDocumentsRead,
    private readonly submitFile: MyFileSubmit,
    private readonly withdrawFile: MyFileWithdraw,
  ) {}

  @Get()
  @ApiOperation({
    summary: "The seller's own draft, decrypted",
    description:
      'The General group, the addresses, the service area the postcode falls in now, the zone ' +
      'and what is still missing. Personal data: the answer is not cached.',
  })
  @ApiOkResponse({ type: MyFileBody })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'file.not-found' })
  @ApiServiceUnavailableResponse({
    type: SellersErrorBody,
    description: 'sellers.unavailable or access.unavailable',
  })
  async read(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MyFileBody> {
    response.setHeader('Cache-Control', NO_STORE);
    const result = await this.myFileRead.execute(context, {});
    const view = this.settle('sellers.my-file-read', context, response, result, 'read');
    return {
      ...view,
      changesRequested: ownChangesRequestedBody(view.changesRequested),
      submission:
        view.submission === null
          ? null
          : {
              revisionNo: view.submission.revisionNo,
              submittedAt: view.submission.submittedAt.toString(),
              reviewDueAt: view.submission.reviewDueAt?.toString() ?? null,
              reviewLate: view.submission.reviewLate,
            },
      taxRegistration:
        view.taxRegistration === null
          ? null
          : {
              registered: view.taxRegistration.registered,
              effectiveFrom: view.taxRegistration.effectiveFrom?.toString() ?? null,
            },
      latestWithdrawal:
        view.latestWithdrawal === null
          ? null
          : { ...view.latestWithdrawal, at: view.latestWithdrawal.at.toString() },
    };
  }

  @Put('general')
  @RequiresStepUp('sellers.store-terms.change')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Save the General group of the draft',
    description:
      'Store name, business name, phone and contact email replace the saved group; an absent, ' +
      'null or blank field is "not entered". The first save needs a phone. Refused on a file ' +
      'with an approved revision (file.change-request-required). The body is never logged.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: SaveGeneralRequest })
  @ApiOkResponse({ type: DraftSavedBody })
  @ApiBadRequestResponse({
    type: SellersErrorBody,
    description: 'validation.failed (details.fields: paths and codes) or phone.required',
  })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'request.csrf or access.denied' })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'file.not-found' })
  @ApiConflictResponse({
    type: SellersErrorBody,
    description: 'file.change-request-required or conflict.stale (read again and retry)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({
    type: SellersErrorBody,
    description: 'request.throttled (details.retryAfterSeconds, Retry-After)',
  })
  @ApiServiceUnavailableResponse({
    type: SellersErrorBody,
    description: 'sellers.unavailable or access.unavailable',
  })
  async putGeneral(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<DraftSavedBody> {
    response.setHeader('Cache-Control', NO_STORE);
    const input = this.shapeOf(
      'sellers.my-file-save-general',
      context,
      request,
      body,
      parseGeneralBody,
    );
    const result = await this.saveGeneral.execute(context, input);
    return this.settle('sellers.my-file-save-general', context, response, result, 'saved');
  }

  @Get('activities')
  @ApiOperation({
    summary: "The seller's own request for business activities, and what an admin assigned",
    description:
      'Ids only. The request is what the seller chose during setup; the assigned set is what ' +
      'an admin confirmed in the review (the approval needs one main activity).',
  })
  @ApiOkResponse({ type: MyActivitiesBody })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'file.not-found' })
  @ApiServiceUnavailableResponse({ type: SellersErrorBody, description: 'sellers.unavailable' })
  async getActivities(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MyActivitiesBody> {
    response.setHeader('Cache-Control', NO_STORE);
    const result = await this.readActivities.execute(context, {});
    const view = this.settle('sellers.my-file-activities-read', context, response, result, 'read');
    return {
      requested:
        view.requested === null
          ? null
          : {
              mainActivityId: view.requested.mainActivityId,
              extraActivityIds: [...view.requested.extraActivityIds],
              requestedAt: view.requested.requestedAt,
            },
      assigned: {
        mainActivityId: view.assigned.mainActivityId,
        extraActivityIds: [...view.assigned.extraActivityIds],
      },
    };
  }

  @Put('activities')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Ask for the business activities of the store',
    description:
      'One main activity and up to nine extras, all active in the Market. This is a request: ' +
      'it does not change what the seller carries; the approval ' +
      'applies it, or the reviewer sets another. An application cannot be submitted without it. ' +
      'Allowed while the seller is not approved.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: SaveActivitiesRequest })
  @ApiOkResponse({ type: ActivitiesSavedBody })
  @ApiConflictResponse({
    type: SellersErrorBody,
    description: 'file.decision-in-progress or conflict.stale (read again and retry)',
  })
  @ApiBadRequestResponse({
    type: SellersErrorBody,
    description: 'validation.failed (details.fields: paths and codes)',
  })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'request.csrf or access.denied' })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'file.not-found' })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({
    type: SellersErrorBody,
    description: 'request.throttled (details.retryAfterSeconds, Retry-After)',
  })
  @ApiServiceUnavailableResponse({
    type: SellersErrorBody,
    description: 'sellers.unavailable or access.unavailable',
  })
  async putActivities(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<ActivitiesSavedBody> {
    response.setHeader('Cache-Control', NO_STORE);
    const input = this.shapeOf(
      'sellers.my-file-activities-save',
      context,
      request,
      body,
      parseActivitiesBody,
    );
    const result = await this.saveActivities.execute(context, input);
    const saved = this.settle(
      'sellers.my-file-activities-save',
      context,
      response,
      result,
      'saved',
    );
    return {
      mainActivityId: saved.mainActivityId,
      extraActivityIds: [...saved.extraActivityIds],
      changed: saved.changed,
      version: saved.version,
    };
  }

  @Put('address')
  @RequiresStepUp('sellers.store-terms.change')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Save the address group of the draft',
    description:
      "The operating address (and the registered one when it differs) in the Market's format, " +
      'and optionally the zone. The answer says at once whether the postcode is inside an area ' +
      'that takes new sellers; an address outside is kept (AC 6). The body is never logged.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: SaveAddressRequest })
  @ApiOkResponse({ type: AddressSavedBody })
  @ApiBadRequestResponse({
    type: SellersErrorBody,
    description: 'validation.failed (details.fields: paths and codes) or timezone.not-selectable',
  })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'request.csrf or access.denied' })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'file.not-found' })
  @ApiConflictResponse({
    type: SellersErrorBody,
    description: 'file.change-request-required or conflict.stale (read again and retry)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({
    type: SellersErrorBody,
    description: 'request.throttled (details.retryAfterSeconds, Retry-After)',
  })
  @ApiServiceUnavailableResponse({
    type: SellersErrorBody,
    description: 'sellers.unavailable or access.unavailable',
  })
  async putAddress(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<AddressSavedBody> {
    response.setHeader('Cache-Control', NO_STORE);
    const input = this.shapeOf(
      'sellers.my-file-save-address',
      context,
      request,
      body,
      parseAddressBody,
    );
    const result = await this.saveAddress.execute(context, input);
    return this.settle('sellers.my-file-save-address', context, response, result, 'saved');
  }

  @Put('tax-registration')
  @RequiresStepUp('sellers.store-terms.change')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Save whether the business is registered for the indirect tax',
    description:
      'The answer (no, or yes with the day the registration started, not in the future) belongs ' +
      'to the draft and to the submitted application; an application cannot be submitted without ' +
      'it. The tax period is written when the application is approved. A save withdraws a pending ' +
      'submission. The body is never logged.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: SaveTaxRegistrationRequest })
  @ApiOkResponse({ type: DraftSavedBody })
  @ApiBadRequestResponse({
    type: SellersErrorBody,
    description:
      'validation.failed (details.fields: paths and codes; effectiveFrom: required, unexpected, ' +
      'format, range or future)',
  })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'request.csrf or access.denied' })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'file.not-found' })
  @ApiConflictResponse({
    type: SellersErrorBody,
    description:
      'file.change-request-required, file.decision-in-progress or conflict.stale (the file is ' +
      'at another version than expectedVersion: read again and retry)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({
    type: SellersErrorBody,
    description: 'request.throttled (details.retryAfterSeconds, Retry-After)',
  })
  @ApiServiceUnavailableResponse({
    type: SellersErrorBody,
    description: 'sellers.unavailable or access.unavailable',
  })
  async putTaxRegistration(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<DraftSavedBody> {
    response.setHeader('Cache-Control', NO_STORE);
    const input = this.shapeOf(
      'sellers.my-file-save-tax-registration',
      context,
      request,
      body,
      parseTaxRegistrationBody,
    );
    const result = await this.saveTaxRegistration.execute(context, input);
    return this.settle('sellers.my-file-save-tax-registration', context, response, result, 'saved');
  }

  @Put('slug')
  @RequiresStepUp('sellers.store-terms.change')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Save the shop slug of the draft',
    description:
      'Saves the chosen slug in the draft; it is not held until the first submission. ' +
      'slug.taken is advisory (submission decides). Counted against the save and the ' +
      'slug-check limits of the account. Refused on a file with an approved revision. ' +
      'The body is never logged.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: SaveSlugRequest })
  @ApiOkResponse({ type: DraftSavedBody })
  @ApiBadRequestResponse({
    type: SellersErrorBody,
    description: 'validation.failed (details.fields), slug.format or slug.reserved',
  })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'request.csrf or access.denied' })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'file.not-found' })
  @ApiConflictResponse({
    type: SellersErrorBody,
    description:
      'slug.taken, file.change-request-required or conflict.stale (read again and retry)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({
    type: SellersErrorBody,
    description: 'request.throttled (details.retryAfterSeconds, Retry-After)',
  })
  @ApiServiceUnavailableResponse({
    type: SellersErrorBody,
    description: 'sellers.unavailable or access.unavailable',
  })
  async putSlug(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<DraftSavedBody> {
    response.setHeader('Cache-Control', NO_STORE);
    const input = this.shapeOf(
      'sellers.my-file-save-slug',
      context,
      request,
      body,
      parseSlugSaveBody,
    );
    const result = await this.saveSlug.execute(context, input);
    return this.settle('sellers.my-file-save-slug', context, response, result, 'saved');
  }

  @Post('slug-check')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Check whether a shop slug is available to this seller',
    description:
      'A POST so the slug stays out of URLs and logs. The answer never says who holds a slug. ' +
      'slug.available is not a promise: the first submission holds the slug. Reads only; counted ' +
      'against the slug-check limit of the account.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: CheckSlugRequest })
  @ApiOkResponse({ type: SlugCheckBody })
  @ApiBadRequestResponse({
    type: SellersErrorBody,
    description: 'validation.failed (details.fields)',
  })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'request.csrf or access.denied' })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'file.not-found' })
  @ApiConflictResponse({ type: SellersErrorBody, description: 'file.change-request-required' })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({
    type: SellersErrorBody,
    description: 'request.throttled (details.retryAfterSeconds, Retry-After)',
  })
  @ApiServiceUnavailableResponse({
    type: SellersErrorBody,
    description: 'sellers.unavailable or access.unavailable',
  })
  async postSlugCheck(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<SlugCheckBody> {
    response.setHeader('Cache-Control', NO_STORE);
    const input = this.shapeOf('sellers.my-file-check-slug', context, request, body, parseSlugBody);
    const result = await this.checkSlug.execute(context, input);
    return this.settle('sellers.my-file-check-slug', context, response, result, 'checked');
  }

  @Put('identifier')
  @RequiresStepUp('sellers.store-terms.change')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Save the business identifier of the draft',
    description:
      "The business number in the Market's scheme (the scheme is the Market's, never sent). " +
      'Format and checksum are checked. In a Market with a register lookup, a number that is new ' +
      'to the file (or whose result is older than the maximum age) is also asked of the official ' +
      'register, and the answer says matched, not-matched or could-not-be-checked. In a Market ' +
      'that shows it, registerName holds the registered name, to be confirmed. A reached daily limit of new numbers refuses the save (lookup.limit). An ' +
      'absent, null or blank value clears it. Saving the same number again changes nothing. ' +
      'Refused on a file with an approved revision. Counted against the save limit. The body is ' +
      'never logged.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: SaveIdentifierRequest })
  @ApiOkResponse({ type: IdentifierSavedBody })
  @ApiBadRequestResponse({
    type: SellersErrorBody,
    description:
      'validation.failed (details.fields), identifier.format or identifier.checksum (codes only)',
  })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'request.csrf or access.denied' })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'file.not-found' })
  @ApiConflictResponse({
    type: SellersErrorBody,
    description: 'file.change-request-required or conflict.stale (read again and retry)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({
    type: SellersErrorBody,
    description:
      'request.throttled or lookup.limit (details.retryAfterSeconds, Retry-After): too many new ' +
      'numbers today',
  })
  @ApiServiceUnavailableResponse({
    type: SellersErrorBody,
    description: 'sellers.unavailable or access.unavailable',
  })
  async putIdentifier(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<IdentifierSavedBody> {
    response.setHeader('Cache-Control', NO_STORE);
    const shaped = this.shapeOf(
      'sellers.my-file-save-identifier',
      context,
      request,
      body,
      parseIdentifierSaveBody,
    );
    // The origin is the resolved client address (ADR-0037), never the body or a forwarded
    // header (identity HF3).
    const input = { ...shaped, origin: clientOriginOf(clientAddressFrom(request)) };
    const result = await this.saveIdentifier.execute(context, input);
    return this.settle('sellers.my-file-save-identifier', context, response, result, 'saved');
  }

  @Post('register-name/confirm')
  @RequiresStepUp('sellers.store-terms.change')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Confirm that the registered business is yours',
    description:
      'The answer Yes to "Is this your business?". The body holds the version of the file the page ' +
      'shows, never a name. The register is asked again; its name is written to the draft only when ' +
      'the number and the version are unchanged and it is still the name that was shown, otherwise ' +
      'the new name comes back to be confirmed. Counted against the save limit and the limits of a ' +
      'number that is checked. The Seller Owner only; refused in an acting-as session. Withdraws a ' +
      'pending submission, as every edit does. Only in a Market that shows the name.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: ConfirmRegisterNameRequest })
  @ApiOkResponse({ type: RegisterNameConfirmedBody })
  @ApiBadRequestResponse({
    type: SellersErrorBody,
    description: 'validation.failed (details.fields)',
  })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'request.csrf or access.denied' })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'file.not-found' })
  @ApiConflictResponse({
    type: SellersErrorBody,
    description:
      'register-name.not-shown (the Market does not show it), file.incomplete (no number saved), ' +
      'file.change-request-required, file.decision-in-progress or conflict.stale',
  })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({
    type: SellersErrorBody,
    description: 'request.throttled or lookup.limit (details.retryAfterSeconds, Retry-After)',
  })
  @ApiServiceUnavailableResponse({
    type: SellersErrorBody,
    description: 'sellers.unavailable or access.unavailable',
  })
  async postConfirmRegisterName(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<RegisterNameConfirmedBody> {
    response.setHeader('Cache-Control', NO_STORE);
    const msg = 'sellers.my-file-confirm-register-name';
    const shaped = this.shapeOf(msg, context, request, body, parseConfirmRegisterNameBody);
    const input = { ...shaped, origin: clientOriginOf(clientAddressFrom(request)) };
    const result = await this.confirmRegisterName.execute(context, input);
    return this.settle(msg, context, response, result, result.ok ? result.value.result : '');
  }

  @Post('identifier-check')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Check a business identifier against the Market scheme',
    description:
      'A POST so the number stays out of URLs and logs. Format and checksum only: no register ' +
      'lookup, nothing stored, no file read. Counted against the save limit of the account. ' +
      'The answer is the display form, or identifier.format / identifier.checksum.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: CheckIdentifierRequest })
  @ApiOkResponse({ type: IdentifierCheckBody })
  @ApiBadRequestResponse({
    type: SellersErrorBody,
    description:
      'validation.failed (details.fields), identifier.format or identifier.checksum (codes only)',
  })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'request.csrf or access.denied' })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({
    type: SellersErrorBody,
    description: 'request.throttled (details.retryAfterSeconds, Retry-After)',
  })
  @ApiServiceUnavailableResponse({
    type: SellersErrorBody,
    description: 'sellers.unavailable or access.unavailable',
  })
  async postIdentifierCheck(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<IdentifierCheckBody> {
    response.setHeader('Cache-Control', NO_STORE);
    const input = this.shapeOf(
      'sellers.my-file-validate-identifier',
      context,
      request,
      body,
      parseIdentifierCheckBody,
    );
    const result = await this.validateIdentifier.execute(context, input);
    return this.settle('sellers.my-file-validate-identifier', context, response, result, 'valid');
  }

  @Get('documents')
  @ApiOperation({
    summary: 'What the seller agrees to when submitting',
    description:
      'The published version of the Seller terms, the licence statement and the statement that ' +
      'the details are true. Submit names the versions shown. For the Seller Owner.',
  })
  @ApiOkResponse({ type: MyFileDocumentsBody })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({
    type: SellersErrorBody,
    description:
      'terms.unavailable (no Seller terms are published or they cannot be read), ' +
      'sellers.unavailable or access.unavailable',
  })
  async documents(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MyFileDocumentsBody> {
    response.setHeader('Cache-Control', NO_STORE);
    const result = await this.readDocuments.execute(context, {});
    const view = this.settle('sellers.my-file-documents-read', context, response, result, 'read');
    const { sellerTerms } = view;
    return {
      ...view,
      sellerTerms: { ...sellerTerms, publishedAt: sellerTerms.publishedAt.toString() },
    };
  }

  @Post('submit')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Submit the saved draft for review',
    description:
      'Creates the pending revision from the saved draft, judged against the Market now: the ' +
      'draft must be complete, the address inside an area that takes new sellers, the slug ' +
      'holdable and the business number not definitely refused by the register (a number with no ' +
      'current result is asked of the register first). At most 5 submissions a day per file. ' +
      'The body names the version of each text the seller ticked (GET sellers/my-file/documents); ' +
      'their acceptance is recorded before the submission. ' +
      'Refused for an account that is not waiting for a decision ' +
      '(seller-access.wrong-state) and for a file that already has an approved revision. A ' +
      'rejected seller submits again: that is its re-application, which the Market limits ' +
      '(seller-access.reapply-limit).',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: SubmitRequest })
  @ApiOkResponse({ type: SubmittedBody })
  @ApiBadRequestResponse({
    type: SellersErrorBody,
    description:
      'validation.failed (details.fields: a tick is missing), slug.format or slug.reserved',
  })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'request.csrf or access.denied' })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'file.not-found' })
  @ApiConflictResponse({
    type: SellersErrorBody,
    description:
      'file.incomplete (details.fields), address.outside-service-area, ' +
      'tax.effective-from-future, terms.outdated (details.document, details.currentVersionNo: ' +
      'show the current text and ask again), identifier.not-matched, slug.taken, file.already-submitted, seller-access.wrong-state, seller-access.reapply-limit, ' +
      'file.change-request-required or conflict.stale (read again and retry)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({
    type: SellersErrorBody,
    description:
      'request.throttled or lookup.limit (details.retryAfterSeconds, Retry-After): too many ' +
      'submissions or new numbers today',
  })
  @ApiServiceUnavailableResponse({
    type: SellersErrorBody,
    description: 'terms.unavailable, sellers.unavailable or access.unavailable',
  })
  async postSubmit(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<SubmittedBody> {
    response.setHeader('Cache-Control', NO_STORE);
    const agreed = this.shapeOf(
      'sellers.my-file-submit',
      context,
      request,
      body,
      parseSubmitBody,
      true,
    );
    // The origin is the resolved client address (ADR-0037), never the body or a forwarded header.
    const result = await this.submitFile.execute(context, {
      agreed,
      origin: clientOriginOf(clientAddressFrom(request)),
    });
    const submitted = this.settle('sellers.my-file-submit', context, response, result, 'submitted');
    return { ...submitted, submittedAt: submitted.submittedAt.toString() };
  }

  @Post('withdraw')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Withdraw the pending submission',
    description:
      'Cancels the pending submission; the draft stays as it is and can be submitted again. ' +
      'At most 10 withdrawals a day per file. Open to an account that is waiting for a decision ' +
      'only (seller-access.wrong-state). The body is empty.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiOkResponse({ type: WithdrawnBody })
  @ApiBadRequestResponse({
    type: SellersErrorBody,
    description: 'validation.failed (a body with fields)',
  })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'request.csrf or access.denied' })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'file.not-found' })
  @ApiConflictResponse({
    type: SellersErrorBody,
    description:
      'file.nothing-to-withdraw, seller-access.wrong-state or conflict.stale (read again and retry)',
  })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({
    type: SellersErrorBody,
    description: 'request.throttled (details.retryAfterSeconds, Retry-After)',
  })
  @ApiServiceUnavailableResponse({
    type: SellersErrorBody,
    description: 'sellers.unavailable or access.unavailable',
  })
  async postWithdraw(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<WithdrawnBody> {
    response.setHeader('Cache-Control', NO_STORE);
    this.shapeOf('sellers.my-file-withdraw', context, request, body, parseEmptyBody, true);
    const result = await this.withdrawFile.execute(context, {});
    return this.settle('sellers.my-file-withdraw', context, response, result, 'withdrawn');
  }

  @Get('form-descriptors')
  @ApiOperation({
    summary: "The form descriptors of the seller's Market",
    description:
      'Address fields in order with label keys and bounds, the postcode pattern, the regions, ' +
      'the zones per region and the phone bound. Market configuration; nothing personal.',
  })
  @ApiOkResponse({ type: FormDescriptorsBody })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({
    type: SellersErrorBody,
    description: 'sellers.unavailable or access.unavailable',
  })
  async descriptors(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<FormDescriptorsBody> {
    const result = await this.formDescriptors.execute(context, {});
    return this.settle('sellers.form-descriptors-read', context, response, result, 'read');
  }

  /** Checks the content type and the body's shape; throws the 415 or 400 answer. Logs a refusal. */
  private shapeOf<T>(
    msg: string,
    context: CallContext,
    request: Request,
    body: unknown,
    parse: (body: unknown) => T | readonly FieldProblem[],
    bodyOptional = false,
  ): T {
    // A route whose body may be absent (submit, withdraw) may come with no body at all, and then has no
    // content type to check; one that comes with a body must send JSON like every other route.
    const hasBody =
      !bodyOptional ||
      Number(request.headers['content-length'] ?? 0) > 0 ||
      request.headers['transfer-encoding'] !== undefined;
    if (hasBody && request.is('application/json') !== 'application/json') {
      this.log(msg, context, 'request.body-unsupported');
      throw fail(415, 'request.body-unsupported');
    }
    const parsed = parse(body);
    if (Array.isArray(parsed)) {
      this.log(msg, context, 'validation.failed');
      throw fail(400, 'validation.failed', { fields: parsed });
    }
    return parsed as T;
  }

  /** Logs the outcome code, then answers the value or throws the mapped error. */
  private settle<T>(
    msg: string,
    context: CallContext,
    response: Response,
    result: Result<T, MyFileError>,
    okCode: string,
  ): T {
    this.log(msg, context, result.ok ? okCode : result.error.code);
    if (!result.ok) throw errorOf(result.error, response);
    return result.value;
  }

  private log(msg: string, context: CallContext, outcome: string): void {
    this.#logger.log({
      msg,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
