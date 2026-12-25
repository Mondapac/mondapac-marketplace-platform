import { Body, Controller, Get, HttpCode, Logger, Put, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { SaveStorefrontLook } from '../application/use-cases/save-appearance-look.use-case';
import { ViewStorefrontLook } from '../application/use-cases/view-appearance-look.use-case';
import { closedBody, refusal } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };

export class PaletteColorsBody {
  @ApiProperty({ example: '#0e5a57', description: 'Primary: buttons and links (`--sf-teal`).' })
  primary!: string;
  @ApiProperty({ description: 'Secondary (`--sf-lagoon`).' }) secondary!: string;
  @ApiProperty({ description: 'Highlight (`--sf-saffron`).' }) highlight!: string;
  @ApiProperty({ description: 'Tint: soft backgrounds (`--sf-mist`).' }) tint!: string;
  @ApiProperty({ description: 'Text (`--sf-ink`).' }) text!: string;
  @ApiProperty({ description: 'Muted text (`--sf-slate`).' }) muted!: string;
  @ApiProperty({ enum: ['white', 'text'], description: 'Text on Highlight (`--sf-on-accent`).' })
  onAccent!: string;
}

export class PaletteBody {
  @ApiProperty({ description: 'A to D (built in, locked) or P1 to P8 (the admin’s own).' })
  code!: string;
  @ApiProperty() name!: string;
  @ApiProperty() builtIn!: boolean;
  @ApiProperty() archived!: boolean;
  @ApiProperty({ description: 'Buyers may pick it in Personalization.' }) buyerChoosable!: boolean;
  @ApiProperty({ type: PaletteColorsBody }) colors!: PaletteColorsBody;
}

export class AppearanceLookBody {
  @ApiProperty({ description: '0 before the first save; send it back as `expectedVersion`.' })
  version!: number;
  @ApiProperty() defaultPalette!: string;
  @ApiProperty({ description: 'Buyers may pick a palette; false hides the section for them.' })
  buyerChoice!: boolean;
  @ApiProperty({ type: [PaletteBody] }) palettes!: PaletteBody[];
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: '{ corners, textSize, radii: {card, tile, hero} px, textScale }',
  })
  shape!: Record<string, unknown>;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: '{ enHeading, enBody, fa, ar }: a font id each.',
  })
  fonts!: Record<string, string>;
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'array', items: { type: 'string' } },
    description: 'Admin only: the font ids per role.',
  })
  fontChoices?: Record<string, string[]>;
  @ApiPropertyOptional({ description: 'Admin only: the store header has a language picker.' })
  languagePicker?: boolean;
  @ApiPropertyOptional({
    type: [String],
    description:
      'Admin only: the languages ticked for the picker, without the default language (always ' +
      'shown). A ticked language that is not published now is not offered to buyers.',
  })
  pickerLanguages?: string[];
  @ApiPropertyOptional({
    type: [String],
    nullable: true,
    description:
      'Admin only: the languages published on the site, the default first; null when they cannot ' +
      'be read now.',
  })
  siteLanguages?: string[] | null;
  @ApiPropertyOptional({
    type: [String],
    description:
      'Public only: the languages the store header offers, the default first; empty means no picker.',
  })
  headerLanguages?: string[];
}

export class SaveAppearanceLookRequest {
  @ApiProperty() expectedVersion!: number;
  @ApiProperty({ description: 'A built-in or non-archived custom palette code.' })
  defaultPalette!: string;
  @ApiProperty() buyerChoice!: boolean;
  @ApiProperty({
    type: [String],
    description: 'Codes buyers may pick; at least one when buyerChoice.',
  })
  buyerPalettes!: string[];
  @ApiProperty({
    type: 'array',
    items: { type: 'object' },
    description:
      'All custom palettes (at most 8): { code P1-P8, name ≤40, colors, archived }. A saved one ' +
      'cannot be left out (archive it). A palette that is not archived must pass the readability ' +
      'gate or the answer is validation.failed with code `contrast` on the colour.',
  })
  customPalettes!: Record<string, unknown>[];
  @ApiProperty({ enum: ['sharp', 'soft', 'round'] }) corners!: string;
  @ApiProperty({ enum: ['standard', 'larger'] }) textSize!: string;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  fonts!: Record<string, string>;
  @ApiPropertyOptional({
    description: 'The language picker of the store header. Left out: stays as it is.',
  })
  languagePicker?: boolean;
  @ApiPropertyOptional({
    type: [String],
    description:
      'The languages to show in the picker, without the default one. A language that was not ticked ' +
      'before must be published on the site. Left out: stays as it is.',
  })
  pickerLanguages?: string[];
}

/**
 * The appearance look of the buyer site (storefront settings, Appearance tab), read and changed by
 * an admin. Thin adapters: each use case does its work behind its gate. Every answer is `no-store`.
 */
@ApiTags('storefront')
@RoutePopulation('admin')
@ReadsSession()
@Controller('storefront/admin/appearance/look')
export class AdminAppearanceLookController {
  readonly #logger = new Logger('AdminAppearanceLookController');

  constructor(
    private readonly view: ViewStorefrontLook,
    private readonly save: SaveStorefrontLook,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The appearance look (admin)',
    description:
      'Needs storefront.appearance.view. Version 0 is the look the site ships with: palette B, ' +
      'buyers choose among A-D, Soft corners, Standard text. Lists the four built-in palettes and ' +
      'the admin’s own, archived ones included.',
  })
  @ApiOkResponse({ type: AppearanceLookBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async one(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, undefined);
    this.#log('storefront.view-look-route', context, result.ok ? 'read' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }

  @Put()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Save the appearance look (admin)',
    description:
      'Needs storefront.appearance.manage. Saves the whole look at once and buyers see it at once ' +
      '(the buyer app caches for a minute). Audited. A stale `expectedVersion` is a conflict.',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse({ type: AppearanceLookBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({ ...ERROR, description: 'storefront.conflict (another admin saved first)' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async put(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, [
      'expectedVersion',
      'defaultPalette',
      'buyerChoice',
      'buyerPalettes',
      'customPalettes',
      'corners',
      'textSize',
      'fonts',
      'languagePicker',
      'pickerLanguages',
    ]);
    if (invalid !== null) throw invalid;
    const result = await this.save.execute(context, requestBody);
    this.#log('storefront.save-look-route', context, result.ok ? 'saved' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }

  #log(msg: string, context: CallContext, outcome: string): void {
    this.#logger.log({
      msg,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
