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
import { AddOccasion } from '../application/use-cases/add-occasion.use-case';
import { EditOccasion } from '../application/use-cases/edit-occasion.use-case';
import { RemoveOccasion } from '../application/use-cases/remove-occasion.use-case';
import { ViewOccasions } from '../application/use-cases/view-occasions.use-case';
import { DOCS, bodyOf, noStore, refuseUnknown, settle } from './http-answers';
import {
  MarketOccasionBody,
  OCCASION_TERM_KEYS,
  OccasionEditRequest,
  OccasionTermsRequest,
  OccasionsPageBody,
  marketOccasionBody,
  occasionsPageBody,
} from './marketing.dto';

const KEY = { name: 'key', description: 'The key of the occasion.' };

/** The occasions of the Market (admin): read, add, change, hide and remove. */
@ApiTags('marketing')
@RoutePopulation('admin')
@ReadsSession()
@Controller('marketing/admin/occasions')
export class AdminOccasionsController {
  readonly #logger = new Logger('AdminOccasionsController');

  constructor(
    private readonly view: ViewOccasions,
    private readonly add: AddOccasion,
    private readonly edit: EditOccasion,
    private readonly removal: RemoveOccasion,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The occasions of the Market with their days in one year (admin)',
    description:
      'Needs marketing.campaign.view. Hidden ones are listed too, at most 50 in all, each with the ' +
      'number of campaigns that have it.',
  })
  @ApiQuery({ name: 'year', required: true, description: 'YYYY' })
  @ApiOkResponse({ type: OccasionsPageBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async list(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OccasionsPageBody> {
    noStore(response);
    refuseUnknown(request.query, ['year']);
    const { year } = request.query;
    const result = await this.view.execute(context, {
      year: typeof year === 'string' && /^\d{4}$/.test(year) ? Number(year) : null,
    });
    return occasionsPageBody(settle(this.#logger, 'marketing.occasions-route', context, result));
  }

  @Post()
  @ApiOperation({
    summary: 'Add an occasion (admin manager)',
    description: 'Needs marketing.campaign.manage. Audited. Its key is made from its name.',
  })
  @ApiHeader(DOCS.csrf)
  @ApiBody({ type: OccasionTermsRequest })
  @ApiCreatedResponse({ type: MarketOccasionBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiConflictResponse({ type: Object, description: 'marketing.changed: try again' })
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async post(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ): Promise<MarketOccasionBody> {
    noStore(response);
    const { dates, ...terms } = bodyOf(request, requestBody, [...OCCASION_TERM_KEYS, 'dates']);
    const result = await this.add.execute(context, { terms, dates });
    return marketOccasionBody(
      settle(this.#logger, 'marketing.add-occasion-route', context, result),
    );
  }

  @Patch(':key')
  @ApiOperation({
    summary: 'Change, hide or show an occasion (admin manager)',
    description:
      'Needs marketing.campaign.manage. Audited. All terms are sent again with the version they ' +
      'were read at. Campaigns keep their occasion and their dates.',
  })
  @ApiHeader(DOCS.csrf)
  @ApiParam(KEY)
  @ApiBody({ type: OccasionEditRequest })
  @ApiOkResponse({ type: MarketOccasionBody })
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiConflictResponse({ type: Object, description: 'marketing.changed: read it again' })
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async patch(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('key') key: string,
    @Body() requestBody: unknown,
  ): Promise<MarketOccasionBody> {
    noStore(response);
    const { dates, expectedVersion, ...terms } = bodyOf(request, requestBody, [
      ...OCCASION_TERM_KEYS,
      'dates',
      'expectedVersion',
    ]);
    const result = await this.edit.execute(context, { key, expectedVersion, terms, dates });
    return marketOccasionBody(
      settle(this.#logger, 'marketing.edit-occasion-route', context, result),
    );
  }

  @Delete(':key')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Remove an occasion no campaign has (admin manager)',
    description: 'Needs marketing.campaign.manage. Audited. One that is used can be hidden.',
  })
  @ApiHeader(DOCS.csrf)
  @ApiParam(KEY)
  @ApiQuery({ name: 'expectedVersion', required: true })
  @ApiNoContentResponse()
  @ApiBadRequestResponse(DOCS.invalid)
  @ApiUnauthorizedResponse(DOCS.unauthenticated)
  @ApiForbiddenResponse(DOCS.denied)
  @ApiNotFoundResponse(DOCS.notFound)
  @ApiConflictResponse({
    type: Object,
    description: 'marketing.in-use: a campaign has it; marketing.changed: read it again',
  })
  @ApiServiceUnavailableResponse(DOCS.unavailable)
  async delete(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('key') key: string,
  ): Promise<void> {
    noStore(response);
    refuseUnknown(request.query, ['expectedVersion']);
    const { expectedVersion: raw } = request.query;
    // 0 is a template no admin has changed.
    const expectedVersion = typeof raw === 'string' && /^\d{1,9}$/.test(raw) ? Number(raw) : null;
    const result = await this.removal.execute(context, { key, expectedVersion });
    settle(this.#logger, 'marketing.remove-occasion-route', context, result);
  }
}
