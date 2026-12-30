import { Body, Controller, Get, HttpCode, Logger, Param, Post, Req, Res } from '@nestjs/common';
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
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { FIXED_LISTS } from '../../../platform/languages/fixed-list-coverage';
import { FlagFixedTexts } from '../application/use-cases/flag-fixed-texts.use-case';
import { MarkFixedTextsReviewed } from '../application/use-cases/mark-fixed-texts-reviewed.use-case';
import { ViewFixedTextFlags } from '../application/use-cases/view-fixed-text-flags.use-case';
import { closedBody, refusal } from './http-answers';

export class FixedTextListBody {
  @ApiProperty({ enum: FIXED_LISTS }) list!: string;
  @ApiProperty({ description: 'Names in the language' }) translated!: number;
  @ApiProperty({ description: 'Of these, how many need human review' }) flagged!: number;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Names the flagged words as they are now; sent back by human-reviewed',
  })
  digest!: string | null;
}

export class FixedTextBody {
  @ApiProperty({ enum: FIXED_LISTS }) list!: string;
  @ApiProperty({ example: 'value:food-contains/peanut' }) ref!: string;
  @ApiProperty({ description: 'The name in the language' }) name!: string;
  @ApiProperty({ type: String, nullable: true, description: 'In the default language' })
  original!: string | null;
}

export class FixedTextFlagsBody {
  @ApiProperty() language!: string;
  @ApiProperty({ type: [FixedTextListBody] }) lists!: FixedTextListBody[];
  @ApiProperty({ type: [FixedTextBody], description: 'Every flagged name' })
  texts!: FixedTextBody[];
}

export class FlagFixedTextsRequest {
  @ApiProperty({ enum: FIXED_LISTS }) list!: string;
}

export class FixedTextsReviewedRequest extends FlagFixedTextsRequest {
  @ApiProperty({ description: 'The digest of the list as it was read' }) digest!: string;
}

export class FixedTextsFlaggedBody {
  @ApiProperty() flagged!: number;
}

export class FixedTextsReviewedBody {
  @ApiProperty() marked!: number;
}

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const LANGUAGE = { name: 'language', description: 'A code of the supported-language registry' };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const NOT_FOUND = { ...ERROR, description: 'languages.not-found' };
const UNAVAILABLE = { ...ERROR, description: 'languages.fixed-lists-unavailable' };

/**
 * The flag "Needs human review" on the names of the fixed lists in one language (ADR-0068 decision 5):
 * categories, attributes, attribute values, tags and certificate types. Admin only; every write is
 * refused in an acting-as session.
 */
@ApiTags('languages')
@RoutePopulation('admin')
@ReadsSession()
@Controller('languages/admin/languages/:language/fixed-texts')
export class AdminFixedTextFlagsController {
  readonly #logger = new Logger('AdminFixedTextFlagsController');

  constructor(
    private readonly view: ViewFixedTextFlags,
    private readonly flagTexts: FlagFixedTexts,
    private readonly markReviewed: MarkFixedTextsReviewed,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The fixed-list names that need human review in one language (admin)',
    description:
      'Needs languages.language.view. Per list the names in the language and how many of them have ' +
      'the flag, and every flagged name beside the default language. A name whose words changed ' +
      'after it was flagged has no flag.',
  })
  @ApiParam(LANGUAGE)
  @ApiOkResponse({ type: FixedTextFlagsBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async read(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { lists, texts } = this.answer(
      context,
      response,
      'view-fixed-text-flags',
      await this.view.execute(context, { language }),
    );
    return { language, lists, texts };
  }

  @Post('flag')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Flag every name of one fixed list as needing human review (admin)',
    description:
      'Needs languages.translation.approve; refused in an acting-as session. For names that AI ' +
      'wrote and somebody imported. The flag stops nothing. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(LANGUAGE)
  @ApiBody({ type: FlagFixedTextsRequest })
  @ApiOkResponse({ type: FixedTextsFlaggedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ ...ERROR, description: 'languages.conflict: try again' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async flag(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const invalid = closedBody(request, body, ['list']);
    if (invalid !== null) throw invalid;
    const { list } = body as Record<string, unknown>;
    const result = await this.flagTexts.execute(context, { language, list });
    return { flagged: this.answer(context, response, 'flag-fixed-texts', result).flagged };
  }

  @Post('human-reviewed')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Take the flag off the names of one fixed list (admin)',
    description:
      'Needs languages.translation.approve; refused in an acting-as session. A person who knows the ' +
      'language read the flagged names, and their words stay. `digest` is that of the list as it was ' +
      'read: other names or words by now are 409 languages.fixed-texts-changed. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(LANGUAGE)
  @ApiBody({ type: FixedTextsReviewedRequest })
  @ApiOkResponse({ type: FixedTextsReviewedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description: 'languages.fixed-texts-changed or languages.conflict',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async reviewed(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const invalid = closedBody(request, body, ['list', 'digest']);
    if (invalid !== null) throw invalid;
    const { list, digest } = body as Record<string, unknown>;
    const result = await this.markReviewed.execute(context, { language, list, digest });
    return { marked: this.answer(context, response, 'mark-fixed-texts-reviewed', result).marked };
  }

  private answer<T, E extends { readonly code: string }>(
    context: CallContext,
    response: Response,
    name: string,
    result: Result<T, E>,
  ): T {
    response.setHeader('Cache-Control', 'no-store');
    this.#logger.log({
      msg: `languages.${name}-route`,
      outcome: result.ok ? 'done' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
