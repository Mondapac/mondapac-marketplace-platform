import {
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
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { AddCampaignPartner } from '../application/use-cases/add-campaign-partner.use-case';
import { CreateCampaignLink } from '../application/use-cases/create-campaign-link.use-case';
import { EditCampaignLink } from '../application/use-cases/edit-campaign-link.use-case';
import { RemoveCampaignLink } from '../application/use-cases/remove-campaign-link.use-case';
import { RemoveCampaignPartner } from '../application/use-cases/remove-campaign-partner.use-case';
import { RenameCampaignPartner } from '../application/use-cases/rename-campaign-partner.use-case';
import { ViewCampaignLinks } from '../application/use-cases/view-campaign-links.use-case';
import {
  CampaignLinkBody,
  CampaignLinkCreateRequest,
  CampaignLinkEditRequest,
  CampaignLinksBody,
  CampaignPartnerAddRequest,
  CampaignPartnerBody,
  CampaignPartnerRenameRequest,
  campaignLinkBody,
  campaignLinksBody,
  campaignPartnerBody,
} from './campaign-link.dto';
import { DOCS, bodyOf, noStore, settle, versionIn } from './http-answers';

const ID = { name: 'id', format: 'uuid' };
const VERSION = {
  name: 'expectedVersion',
  required: true,
  description: 'The version it was read at.',
};

/** The links of a campaign and whose codes its promotions are, for admins (marketing plan PR 4.3). */
@ApiTags('marketing')
@RoutePopulation('admin')
@ReadsSession()
@Controller('marketing/admin')
export class AdminCampaignLinksController {
  readonly #logger = new Logger('AdminCampaignLinksController');

  constructor(
    private readonly view: ViewCampaignLinks,
    private readonly createLink: CreateCampaignLink,
    private readonly editLink: EditCampaignLink,
    private readonly removeLink: RemoveCampaignLink,
    private readonly addPartner: AddCampaignPartner,
    private readonly renamePartner: RenameCampaignPartner,
    private readonly removePartner: RemoveCampaignPartner,
  ) {}

  @Get('campaigns/:id/links')
  @ApiOperation({
    summary: 'The links and partner codes of a campaign (admin)',
    description:
      'Needs marketing.campaign.view. `offersState` says why the codes of the partners are not ' +
      'shown when the caller may not read promotions, or promotions are off.',
  })
  @ApiParam(ID)
  @ApiOkResponse({ type: CampaignLinksBody })
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async getLinks(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') campaignId: string,
  ): Promise<CampaignLinksBody> {
    noStore(response);
    const result = await this.view.execute(context, { campaignId });
    return campaignLinksBody(settle(this.#logger, 'marketing.links-route', context, result));
  }

  @Post('campaigns/:id/links')
  @ApiOperation({
    summary: 'Add a link to a campaign (admin manager)',
    description:
      'Needs marketing.campaign.manage. Audited. Its address is fixed. Not for an ended campaign; at most 50.',
  })
  @ApiHeader(DOCS.csrf)
  @ApiParam(ID)
  @ApiBody({ type: CampaignLinkCreateRequest })
  @ApiCreatedResponse({ type: CampaignLinkBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiConflictResponse({
    type: Object,
    description: 'marketing.link-taken or marketing.invalid-state',
  })
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async postLink(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') campaignId: string,
    @Body() requestBody: unknown,
  ): Promise<CampaignLinkBody> {
    noStore(response);
    const { slug, label, path } = bodyOf(request, requestBody, ['slug', 'label', 'path']);
    const result = await this.createLink.execute(context, { campaignId, slug, label, path });
    return campaignLinkBody(settle(this.#logger, 'marketing.link-create-route', context, result));
  }

  @Patch('campaign-links/:id')
  @ApiOperation({
    summary: 'Change a link: its name, its page, whether it counts (admin manager)',
    description:
      'Needs marketing.campaign.manage. Audited. A link that is off still opens its page.',
  })
  @ApiHeader(DOCS.csrf)
  @ApiParam(ID)
  @ApiBody({ type: CampaignLinkEditRequest })
  @ApiOkResponse({ type: CampaignLinkBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiConflictResponse({ type: Object, description: 'marketing.changed (read it again)' })
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async patchLink(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') linkId: string,
    @Body() requestBody: unknown,
  ): Promise<CampaignLinkBody> {
    noStore(response);
    const { expectedVersion, label, path, active } = bodyOf(request, requestBody, [
      'expectedVersion',
      'label',
      'path',
      'active',
    ]);
    const input = { linkId, expectedVersion, label, path, active };
    const result = await this.editLink.execute(context, input);
    return campaignLinkBody(settle(this.#logger, 'marketing.link-edit-route', context, result));
  }

  @Delete('campaign-links/:id')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Remove a link nobody used (admin manager)',
    description:
      'Needs marketing.campaign.manage. Audited. One that was opened or brought an order stays; switch it off.',
  })
  @ApiHeader(DOCS.csrf)
  @ApiParam(ID)
  @ApiQuery(VERSION)
  @ApiNoContentResponse()
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiConflictResponse({ type: Object, description: 'marketing.changed or marketing.in-use' })
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async deleteLink(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') linkId: string,
  ): Promise<void> {
    noStore(response);
    const expectedVersion = versionIn(request);
    const result = await this.removeLink.execute(context, { linkId, expectedVersion });
    settle(this.#logger, 'marketing.link-remove-route', context, result);
  }

  @Post('campaigns/:id/partners')
  @ApiOperation({
    summary: 'Say whose code a promotion of the campaign is (admin manager)',
    description:
      'Needs marketing.campaign.manage. Audited. The code, its discount and its limits stay with the promotion. The name is not audited.',
  })
  @ApiHeader(DOCS.csrf)
  @ApiParam(ID)
  @ApiBody({ type: CampaignPartnerAddRequest })
  @ApiCreatedResponse({ type: CampaignPartnerBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiConflictResponse({
    type: Object,
    description: 'marketing.partner-taken, marketing.invalid-state or marketing.promotions-off',
  })
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async postPartner(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') campaignId: string,
    @Body() requestBody: unknown,
  ): Promise<CampaignPartnerBody> {
    noStore(response);
    const { promotionId, name } = bodyOf(request, requestBody, ['promotionId', 'name']);
    const result = await this.addPartner.execute(context, { campaignId, promotionId, name });
    return campaignPartnerBody(
      settle(this.#logger, 'marketing.partner-add-route', context, result),
    );
  }

  @Patch('campaign-partners/:id')
  @ApiOperation({
    summary: 'Correct the name of a partner (admin manager)',
    description: 'Needs marketing.campaign.manage. Audited. The name is not audited.',
  })
  @ApiHeader(DOCS.csrf)
  @ApiParam(ID)
  @ApiBody({ type: CampaignPartnerRenameRequest })
  @ApiOkResponse({ type: CampaignPartnerBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiConflictResponse({ type: Object, description: 'marketing.changed (read it again)' })
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async patchPartner(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') partnerId: string,
    @Body() requestBody: unknown,
  ): Promise<CampaignPartnerBody> {
    noStore(response);
    const { expectedVersion, name } = bodyOf(request, requestBody, ['expectedVersion', 'name']);
    const result = await this.renamePartner.execute(context, { partnerId, expectedVersion, name });
    return campaignPartnerBody(
      settle(this.#logger, 'marketing.partner-rename-route', context, result),
    );
  }

  @Delete('campaign-partners/:id')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Take a partner off a code no order used (admin manager)',
    description:
      'Needs marketing.campaign.manage. Audited. The promotion and its code stay as they are.',
  })
  @ApiHeader(DOCS.csrf)
  @ApiParam(ID)
  @ApiQuery(VERSION)
  @ApiNoContentResponse()
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiConflictResponse({ type: Object, description: 'marketing.changed or marketing.in-use' })
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async deletePartner(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') partnerId: string,
  ): Promise<void> {
    noStore(response);
    const expectedVersion = versionIn(request);
    const result = await this.removePartner.execute(context, { partnerId, expectedVersion });
    settle(this.#logger, 'marketing.partner-remove-route', context, result);
  }
}
