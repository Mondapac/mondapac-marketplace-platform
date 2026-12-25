import {
  applyDecorators,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Logger,
  Param,
  Patch,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ApproveCampaignEmail } from '../application/use-cases/approve-campaign-email.use-case';
import { CountCampaignEmail } from '../application/use-cases/count-campaign-email.use-case';
import { CreateCampaignEmail } from '../application/use-cases/create-campaign-email.use-case';
import { DeleteCampaignEmail } from '../application/use-cases/delete-campaign-email.use-case';
import { EditCampaignEmail } from '../application/use-cases/edit-campaign-email.use-case';
import { ScheduleCampaignEmail } from '../application/use-cases/schedule-campaign-email.use-case';
import { SendCampaignEmailSample } from '../application/use-cases/send-campaign-email-sample.use-case';
import { StopCampaignEmail } from '../application/use-cases/stop-campaign-email.use-case';
import { UnscheduleCampaignEmail } from '../application/use-cases/unschedule-campaign-email.use-case';
import { ViewCampaignEmails } from '../application/use-cases/view-campaign-emails.use-case';
import {
  CampaignEmailBody,
  CampaignEmailEditRequest,
  CampaignEmailIdBody,
  CampaignEmailRequest,
  CampaignEmailScheduleRequest,
  CampaignEmailsBody,
  CampaignEmailVersionRequest,
  campaignEmailBody,
  campaignEmailsBody,
  EmailTextsBody,
  PushTextsBody,
} from './campaign-email.dto';
import { bodyOf, DOCS, noStore, settle, versionIn } from './http-answers';

const TERMS = ['channel', 'kind', 'texts', 'linkId', 'groupId'] as const;

/** The answers every route of one email shares, besides its own success and conflict. */
const EmailRoute = (summary: string, description: string, conflict: string) =>
  applyDecorators(
    ApiOperation({ summary, description: `Needs marketing.campaign.manage. ${description}` }),
    ApiHeader(DOCS.csrf),
    ApiParam({ name: 'id', format: 'uuid' }),
    ApiBadRequestResponse(DOCS.invalid),
    ApiUnauthorizedResponse(DOCS.unauthenticated),
    ApiForbiddenResponse(DOCS.denied),
    ApiNotFoundResponse(DOCS.notFound),
    ApiConflictResponse({ type: Object, description: conflict }),
    ApiServiceUnavailableResponse(DOCS.unavailable),
  );

const STATE = 'marketing.changed (read it again) or marketing.invalid-state';
const NOT_READY = `${STATE}, or marketing.email-not-ready (details.reasons)`;
const PROOF =
  'The two-step code marketing.campaign-email.send is for the subject "<id>:<expectedVersion>".';

/** The emails of a campaign, for admins (marketing plan PR 5.3). */
@ApiTags('marketing')
@ApiExtraModels(EmailTextsBody, PushTextsBody)
@RoutePopulation('admin')
@ReadsSession()
@Controller('marketing/admin')
export class AdminCampaignEmailsController {
  readonly #logger = new Logger('AdminCampaignEmailsController');

  constructor(
    private readonly view: ViewCampaignEmails,
    private readonly create: CreateCampaignEmail,
    private readonly edit: EditCampaignEmail,
    private readonly remove: DeleteCampaignEmail,
    private readonly count: CountCampaignEmail,
    private readonly sample: SendCampaignEmailSample,
    private readonly schedule: ScheduleCampaignEmail,
    private readonly unschedule: UnscheduleCampaignEmail,
    private readonly approve: ApproveCampaignEmail,
    private readonly stop: StopCampaignEmail,
  ) {}

  @Get('campaigns/:id/emails')
  @ApiOperation({
    summary: 'The emails of a campaign and what became of them (admin)',
    description:
      'Needs marketing.campaign.view. Numbers only, never who gets an email. At most 20.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: CampaignEmailsBody })
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async getEmails(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') campaignId: string,
  ): Promise<CampaignEmailsBody> {
    noStore(response);
    const result = await this.view.execute(context, { campaignId });
    return campaignEmailsBody(settle(this.#logger, 'marketing.emails-route', context, result));
  }

  @Post('campaigns/:id/emails')
  @EmailRoute(
    'Write a draft email of a campaign (admin manager)',
    'Audited without its texts. Its recipients are counted within a minute or two.',
    'marketing.invalid-state: the campaign ended',
  )
  @ApiBody({ type: CampaignEmailRequest })
  @ApiCreatedResponse({ type: CampaignEmailBody })
  async postEmail(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') campaignId: string,
    @Body() requestBody: unknown,
  ): Promise<CampaignEmailBody> {
    noStore(response);
    const { channel, kind, texts, linkId, groupId } = bodyOf(request, requestBody, TERMS);
    const result = await this.create.execute(context, {
      campaignId,
      channel,
      kind,
      texts,
      linkId,
      groupId,
    });
    return campaignEmailBody(settle(this.#logger, 'marketing.email-create-route', context, result));
  }

  @Patch('campaign-emails/:id')
  @EmailRoute(
    'Change a draft (admin manager)',
    'Audited without its texts. A change needs a new count and a new sample.',
    STATE,
  )
  @ApiBody({ type: CampaignEmailEditRequest })
  @ApiOkResponse({ type: CampaignEmailBody })
  async patchEmail(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') emailId: string,
    @Body() requestBody: unknown,
  ): Promise<CampaignEmailBody> {
    noStore(response);
    const allowed = ['expectedVersion', ...TERMS];
    const { expectedVersion, channel, kind, texts, linkId, groupId } = bodyOf(
      request,
      requestBody,
      allowed,
    );
    const input = { emailId, expectedVersion, channel, kind, texts, linkId, groupId };
    const result = await this.edit.execute(context, input);
    return campaignEmailBody(settle(this.#logger, 'marketing.email-edit-route', context, result));
  }

  @Delete('campaign-emails/:id')
  @HttpCode(204)
  @EmailRoute('Delete a draft (admin manager)', 'Audited.', STATE)
  @ApiQuery({ name: 'expectedVersion', required: true, description: 'The version it was read at.' })
  @ApiNoContentResponse()
  async deleteEmail(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') emailId: string,
  ): Promise<void> {
    noStore(response);
    const expectedVersion = versionIn(request);
    const result = await this.remove.execute(context, { emailId, expectedVersion });
    settle(this.#logger, 'marketing.email-delete-route', context, result);
  }

  @Post('campaign-emails/:id/count')
  @HttpCode(202)
  @EmailRoute(
    'Count the recipients of a draft again (admin manager)',
    'The answer comes with the emails of the campaign within a minute or two.',
    STATE,
  )
  @ApiBody({ type: CampaignEmailVersionRequest })
  @ApiAcceptedResponse({ type: CampaignEmailIdBody })
  async postCount(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') emailId: string,
    @Body() requestBody: unknown,
  ): Promise<CampaignEmailIdBody> {
    noStore(response);
    const { expectedVersion } = bodyOf(request, requestBody, ['expectedVersion']);
    const result = await this.count.execute(context, { emailId, expectedVersion });
    return settle(this.#logger, 'marketing.email-count-route', context, result);
  }

  @Post('campaign-emails/:id/sample')
  @HttpCode(200)
  @EmailRoute(
    'Send a draft to your own address (admin manager)',
    'Audited. One mail per language, marked as a test. At most 10 an hour for one admin.',
    `${NOT_READY}, or marketing.sample-no-address (your address is not confirmed)`,
  )
  @ApiBody({ type: CampaignEmailVersionRequest })
  @ApiOkResponse({ type: CampaignEmailIdBody })
  @ApiTooManyRequestsResponse({ type: Object, description: 'marketing.too-many-samples' })
  async postSample(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') emailId: string,
    @Body() requestBody: unknown,
  ): Promise<CampaignEmailIdBody> {
    noStore(response);
    const { expectedVersion } = bodyOf(request, requestBody, ['expectedVersion']);
    const result = await this.sample.execute(context, { emailId, expectedVersion });
    return settle(this.#logger, 'marketing.email-sample-route', context, result);
  }

  @Post('campaign-emails/:id/schedule')
  @HttpCode(200)
  @EmailRoute(
    'Schedule a draft (admin manager)',
    `Audited. ${PROOF} More recipients than one person may mail: it waits for a second admin.`,
    NOT_READY,
  )
  @ApiBody({ type: CampaignEmailScheduleRequest })
  @ApiOkResponse({ type: CampaignEmailBody })
  async postSchedule(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') emailId: string,
    @Body() requestBody: unknown,
  ): Promise<CampaignEmailBody> {
    noStore(response);
    const { expectedVersion, sendAt } = bodyOf(request, requestBody, ['expectedVersion', 'sendAt']);
    const result = await this.schedule.execute(context, { emailId, expectedVersion, sendAt });
    return campaignEmailBody(
      settle(this.#logger, 'marketing.email-schedule-route', context, result),
    );
  }

  @Post('campaign-emails/:id/unschedule')
  @HttpCode(200)
  @EmailRoute(
    'Take an email that has not started back to a draft (admin manager)',
    'Audited.',
    STATE,
  )
  @ApiBody({ type: CampaignEmailVersionRequest })
  @ApiOkResponse({ type: CampaignEmailBody })
  async postUnschedule(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') emailId: string,
    @Body() requestBody: unknown,
  ): Promise<CampaignEmailBody> {
    noStore(response);
    const { expectedVersion } = bodyOf(request, requestBody, ['expectedVersion']);
    const result = await this.unschedule.execute(context, { emailId, expectedVersion });
    return campaignEmailBody(
      settle(this.#logger, 'marketing.email-unschedule-route', context, result),
    );
  }

  @Post('campaign-emails/:id/approve')
  @HttpCode(200)
  @EmailRoute(
    'Approve a large email as the second person (admin manager)',
    `Audited. ${PROOF} Not for who wrote it last or scheduled it.`,
    `${NOT_READY}, or marketing.second-person-needed`,
  )
  @ApiBody({ type: CampaignEmailVersionRequest })
  @ApiOkResponse({ type: CampaignEmailBody })
  async postApprove(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') emailId: string,
    @Body() requestBody: unknown,
  ): Promise<CampaignEmailBody> {
    noStore(response);
    const { expectedVersion } = bodyOf(request, requestBody, ['expectedVersion']);
    const result = await this.approve.execute(context, { emailId, expectedVersion });
    return campaignEmailBody(
      settle(this.#logger, 'marketing.email-approve-route', context, result),
    );
  }

  @Post('campaign-emails/:id/stop')
  @HttpCode(200)
  @EmailRoute(
    'Stop an email for good (admin manager)',
    'Audited. Before it starts, while it waits or while it is sent: the next customer gets nothing.',
    'marketing.invalid-state: it is a draft or has ended',
  )
  @ApiBody({ schema: { type: 'object', additionalProperties: false } })
  @ApiOkResponse({ type: CampaignEmailBody })
  async postStop(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') emailId: string,
    @Body() requestBody: unknown,
  ): Promise<CampaignEmailBody> {
    noStore(response);
    bodyOf(request, requestBody, []);
    const result = await this.stop.execute(context, { emailId });
    return campaignEmailBody(settle(this.#logger, 'marketing.email-stop-route', context, result));
  }
}
