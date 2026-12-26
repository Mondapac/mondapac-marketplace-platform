import {
  Body,
  Controller,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  type HttpException,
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
  ApiProduces,
  ApiQuery,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
  ApiServiceUnavailableResponse,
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
import { CountMailTexts } from '../application/use-cases/count-mail-texts.use-case';
import {
  ExportMailTexts,
  MAIL_TEXT_EXPORT_COLUMNS,
  type MailTextListFailure,
} from '../application/use-cases/export-mail-texts.use-case';
import { DiscardMailTextDraft } from '../application/use-cases/discard-mail-text-draft.use-case';
import { FindMailText } from '../application/use-cases/find-mail-text.use-case';
import {
  ListMailTexts,
  MAIL_TEXT_SORTS,
  MAIL_TEXT_TOPICS,
  MAIL_TEXT_VIEWS,
} from '../application/use-cases/list-mail-texts.use-case';
import { PublishMailText } from '../application/use-cases/publish-mail-text.use-case';
import { ReturnMailTexts } from '../application/use-cases/return-mail-texts.use-case';
import {
  SaveMailTextDraft,
  type DraftSource,
} from '../application/use-cases/save-mail-text-draft.use-case';
import { ViewMailTextHistory } from '../application/use-cases/view-mail-text-history.use-case';
import { PreviewMailText } from '../application/use-cases/preview-mail-text.use-case';
import { TestMailTexts } from '../application/use-cases/test-mail-texts.use-case';
import { ViewMailText } from '../application/use-cases/view-mail-text.use-case';
import { closedBody, refusal } from './http-answers';
import {
  draftBody,
  MailTextBody,
  mailTextBody,
  MailTextDraftBody,
  MailTextHistoryBody,
  mailTextHistoryBody,
  MailTextCountsBody,
  MailTextListBody,
  MailTextNameBody,
  mailTextListBody,
  MailTextPreviewBody,
  mailTextPreviewBody,
  MailTextsTestedBody,
  mailTextsTestedBody,
  PreviewMailTextRequest,
  TestMailTextsRequest,
  MailTextPublishedBody,
  MailTextsReturnedBody,
  MailTextVersionBody,
  MailTextVersionRequest,
  PublishMailTextRequest,
  RestoreMailTextRequest,
  SaveMailTextDraftRequest,
} from './mail-text.dto';

const ERROR = { type: Object };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const DENIED = { ...ERROR, description: 'access.denied' };
const REFUSED = {
  ...ERROR,
  description: 'access.denied, request.csrf, second-factor.required or enrolment-required',
};
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const NOT_FOUND = { ...ERROR, description: 'notifications.mail-text-not-found' };
const CONFLICT = {
  ...ERROR,
  description:
    'notifications.conflict: another admin changed it first (details.lastChanged); ' +
    'notifications.mail-text-not-editable: nobody edits this email',
};
const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const MAIL = { name: 'mail', description: 'The id of the email in the list.' };
const STATE = {
  name: 'state',
  required: false,
  description: 'The state of an email that has some.',
};
const EDIT = 'Needs notifications.mail-text.view and .edit. Audited. Nothing that is sent changes.';

/** The state in a query: absent for a mail without states. */
const stateOf = (query: Readonly<Record<string, unknown>>): unknown => query.state ?? null;

/** The texts of the emails, for admins (email texts plan PR 1.1). */
@ApiTags('notifications')
@RoutePopulation('admin')
@ReadsSession()
@Controller('notifications/admin/mail-texts')
export class AdminMailTextsController {
  readonly #logger = new Logger('AdminMailTextsController');

  constructor(
    private readonly listed: ListMailTexts,
    private readonly counted: CountMailTexts,
    private readonly exporting: ExportMailTexts,
    private readonly found: FindMailText,
    private readonly viewed: ViewMailText,
    private readonly past: ViewMailTextHistory,
    private readonly saving: SaveMailTextDraft,
    private readonly discarding: DiscardMailTextDraft,
    private readonly publishing: PublishMailText,
    private readonly returning: ReturnMailTexts,
    private readonly previewing: PreviewMailText,
    private readonly testing: TestMailTexts,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Every email the platform sends, and what became of its text (admin)',
    description:
      'Needs notifications.mail-text.view. Views (`view`: all, customers, sellers, admins, agents, ' +
      'edited, attention); `q` searches the name, the subject and the words that are sent; filters below; ' +
      'page numbers (`paging=pages`) or Previous and Next.',
  })
  @ApiQuery({ name: 'view', required: false, enum: MAIL_TEXT_VIEWS })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'recipient', required: false })
  @ApiQuery({ name: 'topic', required: false, enum: MAIL_TEXT_TOPICS })
  @ApiQuery({ name: 'text', required: false, enum: ['default', 'edited', 'draft'] })
  @ApiQuery({
    name: 'translation',
    required: false,
    enum: ['up-to-date', 'out-of-date', 'not-translated'],
  })
  @ApiQuery({ name: 'editor', required: false, description: 'The account of the last change.' })
  @ApiQuery({ name: 'changedFrom', required: false, description: 'An instant; inclusive.' })
  @ApiQuery({ name: 'changedTo', required: false, description: 'An instant; exclusive.' })
  @ApiQuery({ name: 'sort', required: false, enum: MAIL_TEXT_SORTS })
  @ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100; default 25.' })
  @ApiOkResponse({ type: MailTextListBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  async list(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MailTextListBody> {
    const result = await this.listed.execute(context, query);
    return mailTextListBody(this.answer('list-mail-texts-route', context, response, result));
  }

  // These stand before the routes with `:mail`: their names are no emails.
  @Get('counts')
  @ApiOperation({
    summary: 'How many emails each view of the list holds (admin)',
    description:
      'Needs notifications.mail-text.view. Takes the search and the filters of the list, without its view, ' +
      'sort and page.',
  })
  @ApiOkResponse({ type: MailTextCountsBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  async counts(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MailTextCountsBody> {
    const result = await this.counted.execute(context, query);
    const counts = this.answer('count-mail-texts-route', context, response, result);
    return { counts: { ...counts } };
  }

  @Get('export')
  @ApiOperation({
    summary: 'The list of the emails as a CSV or XLSX file (admin)',
    description:
      'Needs notifications.mail-text.view. `format` csv (default) or xlsx; `columns` adds ' +
      `${MAIL_TEXT_EXPORT_COLUMNS.join(', ')} (comma-separated); the id, the name and when it is sent are ` +
      'always there. The emails are `ids` (comma-separated, at most 200) or the view, search, filters and ' +
      'sort of the list. A CSV cell that starts like a formula gets a leading quote.',
  })
  @ApiQuery({ name: 'format', required: false, enum: ['csv', 'xlsx'] })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiProduces('text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @ApiOkResponse({ description: 'emails-<date>.csv or .xlsx, as an attachment' })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large (details.max)' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'notifications.mail-text-translations-unknown: the filter needs the translations',
  })
  async download(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.exporting.execute(context, query);
    const { filename, contentType, chunks } = this.answer(
      'export-mail-texts-route',
      context,
      response,
      result,
    );
    response.status(200);
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await writeChunks(response, chunks);
    } catch {
      // The status is sent already: end the connection, so the reader sees a failed download.
      this.#logger.warn({
        msg: 'notifications.export-mail-texts-route',
        code: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
    }
  }

  @Get('by-text/:id')
  @ApiOperation({
    summary: 'Which email a stored text is of (admin)',
    description:
      'Needs notifications.mail-text.view. For the links of a notice and of a System request, which know ' +
      'only the id of the text.',
  })
  @ApiParam({ name: 'id', description: 'The id of the stored text.' })
  @ApiOkResponse({ type: MailTextNameBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  async byText(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') textId: string,
  ): Promise<MailTextNameBody> {
    const result = await this.found.execute(context, { textId });
    const { mailId, stateId } = this.answer('find-mail-text-route', context, response, result);
    return { mail: mailId, state: stateId };
  }

  @Post('return-all')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Put every edited email back on its default at once (admin)',
    description:
      'For an emergency. Needs notifications.mail-text.view and .publish (protected) and the ' +
      'two-step code notifications.mail-text.return-all. Works while the switch of the Market is ' +
      'off and has no hourly limit. Drafts stay. Audited; every publisher is told.',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse({ type: MailTextsReturnedBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(REFUSED)
  async returnAll(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<MailTextsReturnedBody> {
    this.closed(request, response, body, []);
    const result = await this.returning.execute(context, {});
    const { mails } = this.answer('return-mail-texts-route', context, response, result);
    return { mails };
  }

  @Post('test')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Send tests of up to ten emails to your own address (admin)',
    description:
      'Needs notifications.mail-text.view and .edit. Sends the saved draft, or what is sent now when ' +
      'there is none, with sample values and marked as a test, to the confirmed address of the ' +
      'signed-in admin and to nobody else. Twenty emails an hour for one admin. Audited. The answer ' +
      'says for each email what became of it.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: TestMailTextsRequest })
  @ApiOkResponse({ type: MailTextsTestedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(REFUSED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description: 'notifications.mail-text-test-no-address: your own address is not confirmed',
  })
  async test(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<MailTextsTestedBody> {
    const { mails } = this.closed(request, response, body, ['mails']);
    const result = await this.testing.execute(context, { mails });
    return mailTextsTestedBody(this.answer('test-mail-texts-route', context, response, result));
  }

  @Post(':mail/preview')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Show an email as its reader would get it, with sample values (admin)',
    description:
      'Needs notifications.mail-text.view. Laid out by the renderer of the real emails. Stores and ' +
      'sends nothing. Words with problems are shown too, with the problems. A POST because the ' +
      'words on the screen are in it.',
  })
  @ApiHeader(CSRF)
  @ApiParam(MAIL)
  @ApiBody({ type: PreviewMailTextRequest })
  @ApiOkResponse({ type: MailTextPreviewBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(REFUSED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description: 'notifications.mail-text-not-ready: the email has no typed parts yet',
  })
  async preview(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('mail') mailId: string,
    @Body() body: unknown,
  ): Promise<MailTextPreviewBody> {
    const allowed = ['state', 'source', 'text', 'language'];
    const sent = this.closed(request, response, body, allowed);
    const { state: stateId = null, source, text = null, language = null } = sent;
    const result = await this.previewing.execute(context, {
      mailId,
      stateId,
      source,
      text,
      language,
    });
    return mailTextPreviewBody(this.answer('preview-mail-text-route', context, response, result));
  }

  @Get(':mail')
  @ApiOperation({
    summary: 'One email: its default, the text in force and the draft (admin)',
    description: 'Needs notifications.mail-text.view.',
  })
  @ApiParam(MAIL)
  @ApiQuery(STATE)
  @ApiOkResponse({ type: MailTextBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  async view(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('mail') mailId: string,
    @Query() query: Record<string, unknown>,
  ): Promise<MailTextBody> {
    const result = await this.viewed.execute(context, { mailId, stateId: stateOf(query) });
    return mailTextBody(this.answer('view-mail-text-route', context, response, result));
  }

  @Get(':mail/history')
  @ApiOperation({
    summary: 'Who changed the text of an email that is sent, when, and which words (admin)',
    description: 'Needs notifications.mail-text.view. Newest first, 20 a page.',
  })
  @ApiParam(MAIL)
  @ApiQuery(STATE)
  @ApiQuery({ name: 'before', required: false, description: 'The `next` of the previous page.' })
  @ApiOkResponse({ type: MailTextHistoryBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  async history(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('mail') mailId: string,
    @Query() query: Record<string, unknown>,
  ): Promise<MailTextHistoryBody> {
    const { before } = query;
    const result = await this.past.execute(context, {
      mailId,
      stateId: stateOf(query),
      before:
        before === undefined
          ? null
          : typeof before === 'string' && /^\d{1,9}$/.test(before)
            ? Number(before)
            : 'invalid',
    });
    return mailTextHistoryBody(
      this.answer('view-mail-text-history-route', context, response, result),
    );
  }

  @Put(':mail/draft')
  @ApiOperation({
    summary: 'Save the draft of an email (admin)',
    description: `${EDIT} Any words are saved; the answer names what stops a publish.`,
  })
  @ApiHeader(CSRF)
  @ApiParam(MAIL)
  @ApiBody({ type: SaveMailTextDraftRequest })
  @ApiOkResponse({ type: MailTextDraftBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(REFUSED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async save(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('mail') mail: string,
    @Body() body: unknown,
  ): Promise<MailTextDraftBody> {
    const sent = this.closed(request, response, body, ['state', 'expectedVersion', 'text']);
    return this.saveFrom(context, response, mail, sent, { from: 'written', text: sent.text });
  }

  @Post(':mail/draft/reset')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Write the default of an email in its draft (admin)',
    description: `${EDIT} Publish the draft to put the email back on its default.`,
  })
  @ApiHeader(CSRF)
  @ApiParam(MAIL)
  @ApiBody({ type: MailTextVersionRequest })
  @ApiOkResponse({ type: MailTextDraftBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(REFUSED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async reset(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('mail') mail: string,
    @Body() body: unknown,
  ): Promise<MailTextDraftBody> {
    const sent = this.closed(request, response, body, ['state', 'expectedVersion']);
    return this.saveFrom(context, response, mail, sent, { from: 'default' });
  }

  @Post(':mail/draft/restore')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Write a text of the history in the draft of an email (admin)',
    description: EDIT,
  })
  @ApiHeader(CSRF)
  @ApiParam(MAIL)
  @ApiBody({ type: RestoreMailTextRequest })
  @ApiOkResponse({ type: MailTextDraftBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(REFUSED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async restore(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('mail') mail: string,
    @Body() body: unknown,
  ): Promise<MailTextDraftBody> {
    const sent = this.closed(request, response, body, ['state', 'expectedVersion', 'revision']);
    const source = { from: 'history', revision: sent.revision } as const;
    return this.saveFrom(context, response, mail, sent, source);
  }

  @Post(':mail/draft/discard')
  @HttpCode(200)
  @ApiOperation({ summary: 'Throw the draft of an email away (admin)', description: EDIT })
  @ApiHeader(CSRF)
  @ApiParam(MAIL)
  @ApiBody({ type: MailTextVersionRequest })
  @ApiOkResponse({ type: MailTextVersionBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(REFUSED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async discard(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('mail') mailId: string,
    @Body() body: unknown,
  ): Promise<MailTextVersionBody> {
    const sent = this.closed(request, response, body, ['state', 'expectedVersion']);
    const { state: stateId = null, expectedVersion } = sent;
    const result = await this.discarding.execute(context, { mailId, stateId, expectedVersion });
    const { version } = this.answer('discard-mail-text-draft-route', context, response, result);
    return { version };
  }

  @Post(':mail/publish')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Put the draft of an email in force (admin)',
    description:
      'Needs notifications.mail-text.view and .publish (protected) and the two-step code ' +
      'notifications.mail-text.publish for the `publishSubject` of the draft. Ten an hour for one ' +
      'admin. Audited; every publisher is told, and a second admin looks at it in System requests ' +
      'when the Market reviews content.',
  })
  @ApiHeader(CSRF)
  @ApiParam(MAIL)
  @ApiBody({ type: PublishMailTextRequest })
  @ApiOkResponse({ type: MailTextPublishedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(REFUSED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description:
      `${CONFLICT.description}; notifications.mail-text-editing-off, -no-draft, -unchanged, ` +
      '-default-changed (save the draft again) or -not-a-small-fix',
  })
  @ApiUnprocessableEntityResponse({
    ...ERROR,
    description: 'notifications.mail-text-problems (details.problems)',
  })
  @ApiTooManyRequestsResponse({
    ...ERROR,
    description: 'notifications.mail-text-limit (details.retryAt)',
  })
  async publish(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('mail') mailId: string,
    @Body() body: unknown,
  ): Promise<MailTextPublishedBody> {
    const allowed = ['state', 'expectedVersion', 'changeKind', 'note'];
    const sent = this.closed(request, response, body, allowed);
    const { state: stateId = null, expectedVersion, changeKind, note } = sent;
    const result = await this.publishing.execute(context, {
      mailId,
      stateId,
      expectedVersion,
      changeKind,
      note,
    });
    const view = this.answer('publish-mail-text-route', context, response, result);
    return { version: view.version, revision: view.revision, requestNumber: view.requestNumber };
  }

  private async saveFrom(
    context: CallContext,
    response: Response,
    mailId: string,
    { state: stateId = null, expectedVersion }: Readonly<Record<string, unknown>>,
    source: DraftSource,
  ): Promise<MailTextDraftBody> {
    const input = { mailId, stateId, expectedVersion, source };
    const result = await this.saving.execute(context, input);
    return draftBody(this.answer('save-mail-text-draft-route', context, response, result));
  }

  /** The fields of a closed JSON body. */
  private closed(
    request: Request,
    response: Response,
    body: unknown,
    allowed: readonly string[],
  ): Readonly<Record<string, unknown>> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid: HttpException | null = closedBody(request, body, allowed);
    if (invalid !== null) throw invalid;
    return body as Readonly<Record<string, unknown>>;
  }

  private answer<T>(
    route: string,
    context: CallContext,
    response: Response,
    result: Result<T, MailTextListFailure>,
  ): T {
    response.setHeader('Cache-Control', 'no-store');
    this.#logger.log({
      msg: `notifications.${route}`,
      outcome: result.ok ? 'done' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
