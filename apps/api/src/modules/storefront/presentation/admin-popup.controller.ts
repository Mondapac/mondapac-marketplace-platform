import {
  Body,
  Controller,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Put,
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
  ApiProduces,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { writeChunks } from '../../../platform/list-export';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ApproveStorefrontPopup } from '../application/use-cases/approve-popup.use-case';
import { ArchiveStorefrontPopup } from '../application/use-cases/archive-popup.use-case';
import { CountStorefrontPopups } from '../application/use-cases/count-popups.use-case';
import { DuplicateStorefrontPopup } from '../application/use-cases/duplicate-popup.use-case';
import { RestoreStorefrontPopupVersion } from '../application/use-cases/restore-popup-version.use-case';
import { ExportStorefrontPopups } from '../application/use-cases/export-popups.use-case';
import { CreateStorefrontPopup } from '../application/use-cases/create-popup.use-case';
import { ListStorefrontPopupOffers } from '../application/use-cases/list-popup-offers.use-case';
import { ListStorefrontPopups } from '../application/use-cases/list-popups.use-case';
import { PauseStorefrontPopup } from '../application/use-cases/pause-popup.use-case';
import { ResumeStorefrontPopup } from '../application/use-cases/resume-popup.use-case';
import { SubmitStorefrontPopup } from '../application/use-cases/submit-popup.use-case';
import { UpdateStorefrontPopupDraft } from '../application/use-cases/update-popup-draft.use-case';
import { ViewStorefrontPopupCalendar } from '../application/use-cases/view-popup-calendar.use-case';
import { ViewStorefrontPopup } from '../application/use-cases/view-popup.use-case';
import { ViewStorefrontPopupOverlaps } from '../application/use-cases/view-popup-overlaps.use-case';
import { closedBody, refusal } from './http-answers';
import {
  PopupApproveRequest,
  PopupCalendarBody,
  PopupCountsBody,
  PopupDetailBody,
  PopupListBody,
  PopupOfferChoicesBody,
  PopupOverlapsBody,
  PopupRequest,
  PopupRestoreRequest,
  popupCalendarBody,
  popupDetailBody,
  popupListBody,
  popupOfferChoicesBody,
  popupOverlapsBody,
} from './popup.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const POPUP = { name: 'popup', description: 'A popup id.' };
const DRAFT_FIELDS = [
  'internalName',
  'format',
  'content',
  'targeting',
  'timing',
  'priority',
  'startsAt',
  'endsAt',
  'endsWithOffer',
];
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const FORBIDDEN = { ...ERROR, description: 'access.denied or request.csrf' };
const NOT_FOUND = { ...ERROR, description: 'storefront.popup-not-found' };
const CONFLICT = {
  ...ERROR,
  description:
    'storefront.popup-archived, storefront.popup-version-limit, ' +
    'storefront.popup-version-unreadable, storefront.popup-no-draft, ' +
    'storefront.popup-draft-changed, storefront.popup-not-submitted, storefront.popup-own-draft, ' +
    'storefront.popup-ended, storefront.popup-not-live, storefront.popup-not-paused, ' +
    'storefront.popup-target-invalid or storefront.popup-target-not-served',
};

/**
 * The promotion popups, for admins (john 3 Dec): list, create, copy, change the draft, restore a version, archive; submit,
 * approve (a second admin), pause and resume. Thin adapters: each use case does its work behind its
 * gate. Unsafe requests carry a session cookie, so the Origin and Sec-Fetch-Site checks and the CSRF
 * token apply as on every admin route. Every answer is `Cache-Control: no-store`.
 */
@ApiTags('storefront')
@RoutePopulation('admin')
@ReadsSession()
@Controller('storefront/admin/popups')
export class AdminPopupController {
  readonly #logger = new Logger('AdminPopupController');

  constructor(
    private readonly list: ListStorefrontPopups,
    private readonly count: CountStorefrontPopups,
    private readonly viewCalendar: ViewStorefrontPopupCalendar,
    private readonly listOffers: ListStorefrontPopupOffers,
    private readonly exportList: ExportStorefrontPopups,
    private readonly create: CreateStorefrontPopup,
    private readonly view: ViewStorefrontPopup,
    private readonly viewOverlaps: ViewStorefrontPopupOverlaps,
    private readonly update: UpdateStorefrontPopupDraft,
    private readonly archive: ArchiveStorefrontPopup,
    private readonly submit: SubmitStorefrontPopup,
    private readonly approve: ApproveStorefrontPopup,
    private readonly pause: PauseStorefrontPopup,
    private readonly resume: ResumeStorefrontPopup,
    private readonly duplicate: DuplicateStorefrontPopup,
    private readonly restore: RestoreStorefrontPopupVersion,
  ) {}

  private answer<T, U>(
    msg: string,
    context: CallContext,
    result: Result<T, { readonly code: string } & Record<string, unknown>>,
    body: (value: T) => U,
  ): U {
    this.#logger.log({
      msg,
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return body(result.value);
  }

  @Get()
  @ApiOperation({
    summary: 'The popups of the Market, as a super list (admin)',
    description:
      'Needs storefront.popup.read. The list query contract: `view` (all, one status, or attention), `q` ' +
      '(part of the name), `kind` (modal or top-bar), `endsFrom` and `endsTo` (ISO instants), `sort` ' +
      '(updated, name, starts, ends, priority, status, views), `direction`, `page`, `pageSize` and ' +
      '`paging` (pages or prev-next). An unknown key is refused. Each row also says where the popup ' +
      'is shown, its offer now and its views of the last 7 days; what an owner does not answer is ' +
      'unknown (null or `unknown`), never gone, ended or 0.',
  })
  @ApiQuery({ name: 'view', required: false })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'kind', required: false })
  @ApiQuery({ name: 'endsFrom', required: false })
  @ApiQuery({ name: 'endsTo', required: false })
  @ApiQuery({ name: 'sort', required: false })
  @ApiQuery({ name: 'direction', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiQuery({ name: 'paging', required: false })
  @ApiOkResponse({ type: PopupListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async index(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.list.execute(context, { query: request.query });
    return this.answer('storefront.list-popups-route', context, result, popupListBody);
  }

  @Get('counts')
  @ApiOperation({
    summary: 'How many popups each view holds (admin)',
    description:
      'Needs storefront.popup.read. Under the same `q`, `kind`, `endsFrom` and `endsTo` as the ' +
      'list; the views are the tabs of the list.',
  })
  @ApiOkResponse({ type: PopupCountsBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async counts(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.count.execute(context, { query: request.query });
    return this.answer('storefront.count-popups-route', context, result, (counts) => ({ counts }));
  }

  @Get('calendar')
  @ApiOperation({
    summary: 'The popups of a span of days, and which of them overlap (admin)',
    description:
      'Needs storefront.popup.read. `from` and `to`: ISO instants, at most 31 days apart. Every ' +
      'popup not archived whose window touches the span, and the pairs (draft, waiting, scheduled ' +
      'or live) a buyer could meet on the same page at the same time, with the one offered first.',
  })
  @ApiQuery({ name: 'from', required: true })
  @ApiQuery({ name: 'to', required: true })
  @ApiOkResponse({ type: PopupCalendarBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async calendar(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewCalendar.execute(context, { query: request.query });
    return this.answer('storefront.view-popup-calendar-route', context, result, popupCalendarBody);
  }

  @Get('offers')
  @ApiOperation({
    summary: 'The offers a popup may advertise (admin)',
    description:
      'Needs storefront.popup.edit, no promotions key. The first-order discount and the platform ' +
      'promotions that may be advertised (never one that needs a code, is over or is a ' +
      "seller's own), each with whether it can be used now and why not. `q`: part of the name; " +
      '`offer`: the key of one offer to describe as well (first-order, promotion:<id> or ' +
      'product-special:<product id>).',
  })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'offer', required: false })
  @ApiOkResponse({ type: PopupOfferChoicesBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async offers(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.listOffers.execute(context, { query: request.query });
    return this.answer(
      'storefront.list-popup-offers-route',
      context,
      result,
      popupOfferChoicesBody,
    );
  }

  @Get('export')
  @ApiOperation({
    summary: 'The popups list as a CSV or XLSX file (admin)',
    description:
      'Needs storefront.popup.read. `format` csv (default) or xlsx; `columns` adds where, ' +
      'offer, views, rate, attention, priority, updated, draft (comma-separated); popup id, name, format, status, starts and ends are ' +
      'always there. The popups are `ids` (comma-separated, at most 200; an id that is not a popup ' +
      'of the Market refuses the whole file as not found) or the view, filters and sort of the ' +
      'list, at most 10,000. Names are text (a CSV cell that starts like a formula is guarded).',
  })
  @ApiQuery({ name: 'format', required: false })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiProduces('text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @ApiOkResponse({ description: 'popups-<date>.csv or popups-<date>.xlsx, as an attachment' })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse(NOT_FOUND)
  async download(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.exportList.execute(context, { query: request.query });
    this.#logger.log({
      msg: 'storefront.export-popups-route',
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) {
      const error = refusal(result.error, context, this.#logger);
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
      // The status line is gone: end the connection, so the client sees a failed download.
      this.#logger.warn({
        msg: 'storefront.export-popups-route',
        code: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
    }
  }

  @Post()
  @ApiOperation({
    summary: 'Create a popup, as a draft (admin)',
    description:
      'Needs storefront.popup.edit. Plain text only, no URL: the button opens an allow-listed site ' +
      'path. Buyers see nothing until a second platform admin approves it. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: PopupRequest })
  @ApiCreatedResponse({ type: PopupDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  async post(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, DRAFT_FIELDS);
    if (invalid !== null) throw invalid;
    const result = await this.create.execute(context, body);
    return this.answer('storefront.create-popup-route', context, result, popupDetailBody);
  }

  @Get(':popup')
  @ApiOperation({
    summary: 'A popup: draft, live version and versions (admin)',
    description: 'Needs storefront.popup.read.',
  })
  @ApiParam(POPUP)
  @ApiOkResponse({ type: PopupDetailBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse(NOT_FOUND)
  async one(
    @Call() context: CallContext,
    @Param('popup') popup: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, { popup });
    return this.answer('storefront.view-popup-route', context, result, popupDetailBody);
  }

  @Get(':popup/overlaps')
  @ApiOperation({
    summary: 'The popups that compete with this one, in order (admin)',
    description:
      'Needs storefront.popup.read. The live and scheduled popups that a buyer could meet on the ' +
      'same page, device and time as the draft (or the live version, with no draft), in the order ' +
      'buyers are offered them; `before` and `after` are the priorities that put this popup beside ' +
      'each. Nothing is changed.',
  })
  @ApiParam(POPUP)
  @ApiOkResponse({ type: PopupOverlapsBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse(NOT_FOUND)
  async overlaps(
    @Call() context: CallContext,
    @Param('popup') popup: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewOverlaps.execute(context, { popup });
    return this.answer('storefront.view-popup-overlaps-route', context, result, popupOverlapsBody);
  }

  @Put(':popup')
  @HttpCode(200)
  @ApiOperation({
    summary: "Replace a popup's draft (admin)",
    description:
      'Needs storefront.popup.edit. The whole body again; saved as a new version, and a ' +
      'submission for approval is withdrawn. The format never changes. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(POPUP)
  @ApiBody({ type: PopupRequest })
  @ApiOkResponse({ type: PopupDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async put(
    @Call() context: CallContext,
    @Param('popup') popup: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, DRAFT_FIELDS);
    if (invalid !== null) throw invalid;
    const result = await this.update.execute(context, { popup, body });
    return this.answer('storefront.update-popup-draft-route', context, result, popupDetailBody);
  }

  @Post(':popup/duplicate')
  @ApiOperation({
    summary: 'Copy a popup as a new draft (admin)',
    description:
      'Needs storefront.popup.edit. The draft, else the live version, of any popup (an archived one ' +
      'too) becomes the draft of a new popup named "<name> (copy)", with a window of seven days ' +
      'from the next midnight in the Market. No numbers or approval are copied. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(POPUP)
  @ApiCreatedResponse({ type: PopupDetailBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async duplicatePopup(
    @Call() context: CallContext,
    @Param('popup') popup: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.duplicate.execute(context, { popup });
    return this.answer('storefront.duplicate-popup-route', context, result, popupDetailBody);
  }

  @Post(':popup/restore')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Copy an earlier version into the draft (admin)',
    description:
      'Needs storefront.popup.edit. Saved as a new version exactly as it was, its dates too; a ' +
      'submission for approval is withdrawn, and the replaced draft stays in the versions. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(POPUP)
  @ApiBody({ type: PopupRestoreRequest })
  @ApiOkResponse({ type: PopupDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({
    ...ERROR,
    description: 'storefront.popup-not-found or storefront.popup-version-not-found',
  })
  @ApiConflictResponse(CONFLICT)
  async restoreVersion(
    @Call() context: CallContext,
    @Param('popup') popup: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['versionNo']);
    if (invalid !== null) throw invalid;
    const result = await this.restore.execute(context, { popup, body });
    return this.answer('storefront.restore-popup-version-route', context, result, popupDetailBody);
  }

  @Post(':popup/approve')
  @HttpCode(200)
  @ApiOperation({
    summary: "Approve a popup's submitted draft (admin)",
    description:
      'Needs storefront.popup.approve (protected). The body names the version the admin reviewed. ' +
      'Never the admin who saved the draft or sent it for approval. The page scopes must still be ' +
      'live in this Market and the delivery areas must exist (storefront.popup-target-invalid); a ' +
      'target the buyer site cannot show is refused with storefront.popup-target-not-served ' +
      '(details.fields). A draft with `endsWithOffer` gets its ' +
      "end now: the offer's end, at most 90 days after the start. Audited.",
  })
  @ApiHeader(CSRF)
  @ApiParam(POPUP)
  @ApiBody({ type: PopupApproveRequest })
  @ApiOkResponse({ type: PopupDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async approveDraft(
    @Call() context: CallContext,
    @Param('popup') popup: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['versionNo']);
    if (invalid !== null) throw invalid;
    const result = await this.approve.execute(context, { popup, body });
    return this.answer('storefront.approve-popup-route', context, result, popupDetailBody);
  }

  @Post(':popup/submit')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Send a popup draft for approval (admin)',
    description:
      'Needs storefront.popup.edit. Buyers keep seeing the live version until a second platform admin approves. Changing the draft again withdraws the submission. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(POPUP)
  @ApiOkResponse({ type: PopupDetailBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async submitPopup(
    @Call() context: CallContext,
    @Param('popup') popup: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.submit.execute(context, { popup });
    return this.answer('storefront.submit-popup-route', context, result, popupDetailBody);
  }

  @Post(':popup/pause')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Pause a live popup (admin)',
    description:
      'Needs storefront.popup.pause. It stops being served at once, with no approval (buyer reads may be cached for up to 60 seconds). Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(POPUP)
  @ApiOkResponse({ type: PopupDetailBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async pausePopup(
    @Call() context: CallContext,
    @Param('popup') popup: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.pause.execute(context, { popup });
    return this.answer('storefront.pause-popup-route', context, result, popupDetailBody);
  }

  @Post(':popup/resume')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Resume a paused popup (admin)',
    description: 'Needs storefront.popup.approve (protected). Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(POPUP)
  @ApiOkResponse({ type: PopupDetailBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async resumePopup(
    @Call() context: CallContext,
    @Param('popup') popup: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.resume.execute(context, { popup });
    return this.answer('storefront.resume-popup-route', context, result, popupDetailBody);
  }

  @Post(':popup/archive')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Archive a popup (admin)',
    description: 'Needs storefront.popup.edit. It is never served again. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(POPUP)
  @ApiOkResponse({ type: PopupDetailBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async archivePopup(
    @Call() context: CallContext,
    @Param('popup') popup: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.archive.execute(context, { popup });
    return this.answer('storefront.archive-popup-route', context, result, popupDetailBody);
  }
}
