import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Logger,
  Param,
  Patch,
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
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Clock } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { CLOCK } from '../../../platform/clock/clock.module';
import { CreateCampaign } from '../application/use-cases/create-campaign.use-case';
import { DeleteCampaign } from '../application/use-cases/delete-campaign.use-case';
import { EditCampaign } from '../application/use-cases/edit-campaign.use-case';
import { EndCampaign } from '../application/use-cases/end-campaign.use-case';
import { ScheduleCampaign } from '../application/use-cases/schedule-campaign.use-case';
import { SetCampaignContent } from '../application/use-cases/set-campaign-content.use-case';
import { SetCampaignPromotions } from '../application/use-cases/set-campaign-promotions.use-case';
import { UnscheduleCampaign } from '../application/use-cases/unschedule-campaign.use-case';
import { ViewCampaignFormOptions } from '../application/use-cases/view-campaign-form-options.use-case';
import { ViewCampaign } from '../application/use-cases/view-campaign.use-case';
import { campaignStateOf, type CampaignRecord } from '../domain/campaign';
import { DOCS, bodyOf, noStore, refuseUnknown, settle } from './http-answers';
import {
  CAMPAIGN_TERM_KEYS,
  CampaignBody,
  CampaignContentRequest,
  CampaignDetailsBody,
  CampaignEditRequest,
  CampaignFormOptionsBody,
  CampaignPromotionsRequest,
  CampaignTermsRequest,
  CampaignVersionRequest,
  campaignBody,
  campaignDetailsBody,
  campaignFormOptionsBody,
} from './marketing.dto';

const ID = { name: 'id', format: 'uuid' };
const CONFLICT = {
  type: Object,
  description: 'marketing.changed (read it again) or marketing.invalid-state',
};
const STEP_UP = {
  type: Object,
  description: 'access.denied, request.csrf, second-factor.required or enrolment-required',
};

/**
 * Campaigns for admins: one campaign with its offers, and every change of it. Whether a change
 * needs a fresh two-step code depends on the budget, so it is asked of the use case, not the route.
 */
@ApiTags('marketing')
@RoutePopulation('admin')
@ReadsSession()
@Controller('marketing/admin/campaigns')
export class AdminCampaignsController {
  readonly #logger = new Logger('AdminCampaignsController');

  constructor(
    private readonly options: ViewCampaignFormOptions,
    private readonly view: ViewCampaign,
    private readonly create: CreateCampaign,
    private readonly edit: EditCampaign,
    private readonly schedule: ScheduleCampaign,
    private readonly unschedule: UnscheduleCampaign,
    private readonly end: EndCampaign,
    private readonly remove: DeleteCampaign,
    private readonly setPromotions: SetCampaignPromotions,
    private readonly setContent: SetCampaignContent,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Get('form-options')
  @ApiOperation({
    summary: 'What the campaign form needs to know about the Market (admin)',
    description:
      'Needs marketing.campaign.view. Currency, time zone, the budget that needs a two-step code ' +
      'and the occasion templates.',
  })
  @ApiOkResponse({ type: CampaignFormOptionsBody })
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async getFormOptions(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CampaignFormOptionsBody> {
    noStore(response);
    const result = await this.options.execute(context, {});
    return campaignFormOptionsBody(
      settle(this.#logger, 'marketing.form-options-route', context, result),
    );
  }

  @Post()
  @ApiOperation({
    summary: 'Create a campaign as a draft (admin manager)',
    description: 'Needs marketing.campaign.manage. Audited. A draft needs no two-step code.',
  })
  @ApiHeader(DOCS.csrf)
  @ApiBody({ type: CampaignTermsRequest })
  @ApiCreatedResponse({ type: CampaignBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async post(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ): Promise<CampaignBody> {
    noStore(response);
    const terms = bodyOf(request, requestBody, CAMPAIGN_TERM_KEYS);
    const result = await this.create.execute(context, { terms });
    return this.body(settle(this.#logger, 'marketing.create-route', context, result));
  }

  @Get(':id')
  @ApiOperation({
    summary: 'One campaign with its offers and what is not ready (admin)',
    description:
      'Needs marketing.campaign.view. `offers.state` says why the promotions are not shown when ' +
      'the caller may not read them, or promotions are off.',
  })
  @ApiParam(ID)
  @ApiOkResponse({ type: CampaignDetailsBody })
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async getOne(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') campaignId: string,
  ): Promise<CampaignDetailsBody> {
    noStore(response);
    const result = await this.view.execute(context, { campaignId });
    return campaignDetailsBody(settle(this.#logger, 'marketing.view-route', context, result));
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Edit a campaign (admin manager)',
    description:
      'All terms are sent again with the version they were read at. The kind is fixed once the ' +
      'campaign is planned, the start once it has started, and an ended campaign is not edited. ' +
      'A larger budget of a planned campaign above the threshold, or no limit, needs a fresh ' +
      'two-step code.',
  })
  @ApiHeader(DOCS.csrf)
  @ApiParam(ID)
  @ApiBody({ type: CampaignEditRequest })
  @ApiOkResponse({ type: CampaignBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(STEP_UP)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiConflictResponse(CONFLICT)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async patch(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') campaignId: string,
    @Body() requestBody: unknown,
  ): Promise<CampaignBody> {
    noStore(response);
    const { expectedVersion, ...terms } = bodyOf(request, requestBody, [
      ...CAMPAIGN_TERM_KEYS,
      'expectedVersion',
    ]);
    const result = await this.edit.execute(context, { campaignId, expectedVersion, terms });
    return this.body(settle(this.#logger, 'marketing.edit-route', context, result));
  }

  @Post(':id/schedule')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Plan a draft: it runs by its dates (admin manager)',
    description:
      'A budget above the threshold of the Market, or no limit, needs a fresh two-step code. No ' +
      'promotion is started or changed.',
  })
  @ApiHeader(DOCS.csrf)
  @ApiParam(ID)
  @ApiBody({ type: CampaignVersionRequest })
  @ApiOkResponse({ type: CampaignBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(STEP_UP)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiConflictResponse(CONFLICT)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async postSchedule(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') campaignId: string,
    @Body() requestBody: unknown,
  ): Promise<CampaignBody> {
    noStore(response);
    const { expectedVersion } = bodyOf(request, requestBody, ['expectedVersion']);
    const result = await this.schedule.execute(context, { campaignId, expectedVersion });
    return this.body(settle(this.#logger, 'marketing.schedule-route', context, result));
  }

  @Post(':id/unschedule')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Take a campaign that has not started back to a draft (admin manager)',
    description: 'Needs marketing.campaign.manage. Audited.',
  })
  @ApiHeader(DOCS.csrf)
  @ApiParam(ID)
  @ApiBody({ type: CampaignVersionRequest })
  @ApiOkResponse({ type: CampaignBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiConflictResponse(CONFLICT)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async postUnschedule(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') campaignId: string,
    @Body() requestBody: unknown,
  ): Promise<CampaignBody> {
    noStore(response);
    const { expectedVersion } = bodyOf(request, requestBody, ['expectedVersion']);
    const result = await this.unschedule.execute(context, { campaignId, expectedVersion });
    return this.body(settle(this.#logger, 'marketing.unschedule-route', context, result));
  }

  @Post(':id/end')
  @HttpCode(200)
  @ApiOperation({
    summary: 'End a running campaign now (admin manager)',
    description:
      'Needs marketing.campaign.manage. Its promotions go on by their own terms. Audited.',
  })
  @ApiHeader(DOCS.csrf)
  @ApiParam(ID)
  @ApiBody({ type: CampaignVersionRequest })
  @ApiOkResponse({ type: CampaignBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiConflictResponse(CONFLICT)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async postEnd(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') campaignId: string,
    @Body() requestBody: unknown,
  ): Promise<CampaignBody> {
    noStore(response);
    const { expectedVersion } = bodyOf(request, requestBody, ['expectedVersion']);
    const result = await this.end.execute(context, { campaignId, expectedVersion });
    return this.body(settle(this.#logger, 'marketing.end-route', context, result));
  }

  @Put(':id/promotions')
  @ApiOperation({
    summary: 'Set which promotions belong to a campaign (admin manager)',
    description:
      'Needs marketing.campaign.manage, and promotions.promotion.manage to add one. Only the ' +
      "platform's own promotions, each in one campaign at most. No promotion is changed.",
  })
  @ApiHeader(DOCS.csrf)
  @ApiParam(ID)
  @ApiBody({ type: CampaignPromotionsRequest })
  @ApiOkResponse({ type: CampaignBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiConflictResponse({
    type: Object,
    description:
      'marketing.changed, marketing.invalid-state, marketing.promotion-taken or ' +
      'marketing.promotions-off',
  })
  @ApiServiceUnavailableResponse({
    type: Object,
    description: 'marketing.unavailable or marketing.promotions-unavailable',
  })
  async putPromotions(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') campaignId: string,
    @Body() requestBody: unknown,
  ): Promise<CampaignBody> {
    noStore(response);
    const { expectedVersion, promotionIds } = bodyOf(request, requestBody, [
      'expectedVersion',
      'promotionIds',
    ]);
    const result = await this.setPromotions.execute(context, {
      campaignId,
      expectedVersion,
      promotionIds,
    });
    return this.body(settle(this.#logger, 'marketing.promotions-route', context, result));
  }

  @Put(':id/content')
  @ApiOperation({
    summary: 'Set the pages, popups, slides and showcases of a campaign (admin manager)',
    description:
      'Needs marketing.campaign.manage, and the storefront read key of a kind to add one of it. ' +
      'Audited. The content itself, its dates and its approval do not change.',
  })
  @ApiHeader(DOCS.csrf)
  @ApiParam(ID)
  @ApiBody({ type: CampaignContentRequest })
  @ApiOkResponse({ type: CampaignBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiConflictResponse(CONFLICT)
  @ApiServiceUnavailableResponse({
    type: Object,
    description: 'marketing.unavailable or marketing.content-unavailable',
  })
  async putContent(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') campaignId: string,
    @Body() requestBody: unknown,
  ): Promise<CampaignBody> {
    noStore(response);
    const { expectedVersion, content } = bodyOf(request, requestBody, [
      'expectedVersion',
      'content',
    ]);
    const result = await this.setContent.execute(context, {
      campaignId,
      expectedVersion,
      content,
    });
    return this.body(settle(this.#logger, 'marketing.content-route', context, result));
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Delete a draft (admin manager)',
    description: 'Needs marketing.campaign.manage. Audited. Its promotions stay as they are.',
  })
  @ApiHeader(DOCS.csrf)
  @ApiParam(ID)
  @ApiQuery({
    name: 'expectedVersion',
    required: true,
    description: 'The version the campaign was read at.',
  })
  @ApiNoContentResponse()
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiConflictResponse(CONFLICT)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async deleteOne(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') campaignId: string,
  ): Promise<void> {
    noStore(response);
    refuseUnknown(request.query, ['expectedVersion']);
    const { expectedVersion: raw } = request.query;
    const expectedVersion =
      typeof raw === 'string' && /^[1-9]\d{0,8}$/.test(raw) ? Number(raw) : null;
    const result = await this.remove.execute(context, { campaignId, expectedVersion });
    settle(this.#logger, 'marketing.delete-route', context, result);
  }

  private body(campaign: CampaignRecord): CampaignBody {
    return campaignBody(campaign, campaignStateOf(campaign, this.clock.now()));
  }
}
