import { Controller, Get, Logger, Param, Res, StreamableFile } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { MarketFromPath } from '../../../platform/http/market-from-path.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { ViewPublicStorefrontLook } from '../application/use-cases/view-public-appearance-look.use-case';
import { ViewPublicStorefrontLogo } from '../application/use-cases/view-public-site-logo.use-case';
import { ViewStorefrontLogoImage } from '../application/use-cases/view-site-logo-image.use-case';
import { refusal } from './http-answers';

const ERROR = { type: Object };
const SIZES = ['h40', 'h80', 'm32', 'm64'].flatMap((s) => [s, `${s}.webp`, `${s}.avif`]);

/** What the buyer site shows as its logo, for the buyer app. No session is read. */
@ApiTags('storefront')
@RoutePopulation('customer')
@Controller('storefront/appearance')
export class PublicSiteLogoController {
  readonly #logger = new Logger('PublicSiteLogoController');

  constructor(
    private readonly view: ViewPublicStorefrontLogo,
    private readonly look: ViewPublicStorefrontLook,
  ) {}

  @Get()
  @RateLimit('public-catalogue')
  @ApiOperation({
    summary: 'The storefront appearance (public): logo and look',
    description:
      'No session needed. Each slot is null until an admin saves a picture for it. `footer` is ' +
      'null unless the footer has its own logo (then the footer shows `main`). `altText` null ' +
      'means: read the store name. Picture paths carry the picture id, which changes with each ' +
      'upload. `palettes` (not archived), `defaultPalette`, `buyerChoice`, `shape` and `fonts` are the ' +
      'look an admin set (the code values until one is saved). `headerLanguages` lists the languages of ' +
      'the header’s language picker, the default first; empty means no picker. Not cacheable here (`no-store`); the buyer app caches for a minute.',
  })
  @ApiOkResponse({
    description:
      '{ logo, version, defaultPalette, buyerChoice, palettes, shape, fonts, headerLanguages }',
  })
  async read(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, undefined);
    this.#logger.log({
      msg: 'storefront.view-public-logo-route',
      outcome: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    const look = await this.look.execute(context, undefined);
    if (!look.ok) throw refusal(look.error, context, this.#logger);
    // The cards of the Appearance tab sit beside `logo`; `version` is the look's.
    return { logo: result.value, ...look.value };
  }
}

/**
 * The buyer-facing site logo picture route. No session is read; the Market is in the path (an
 * `<img>` cannot send a header). The picture id is unguessable and a new upload has a new id, so
 * the answer is cached for a year. It serves any uploaded picture by id, saved or not: a logo is
 * not secret, and an uploaded but never saved picture is reachable only by whoever holds its id
 * (the uploading admin). The admin preview route needs a permission instead.
 */
@ApiTags('storefront')
@RoutePopulation('customer')
@MarketFromPath()
@RateLimit('public-media')
@Controller('storefront/site-logo-images')
export class PublicSiteLogoImageController {
  readonly #logger = new Logger('PublicSiteLogoImageController');

  constructor(private readonly image: ViewStorefrontLogoImage) {}

  @Get(':market/:imageId/:size')
  @ApiOperation({
    summary: 'One rendition of a site logo picture (public)',
    description:
      'No session needed; the Market is in the path. `size` is h40 or h80 (m32 or m64 for the ' +
      'small mark) for the PNG, or with `.webp` or `.avif` after it for that format. Always ' +
      'metadata-free. `Cache-Control: public, max-age=31536000, immutable` (the id is the version) ' +
      'and `Cross-Origin-Resource-Policy: cross-origin`.',
  })
  @ApiParam({ name: 'market', description: 'The Market id: two capital letters' })
  @ApiParam({ name: 'imageId', description: 'A site logo picture id. A UUID v7.' })
  @ApiParam({ name: 'size', enum: SIZES })
  @ApiOkResponse({ description: 'image/png, image/webp or image/avif bytes' })
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.site-logo-image-not-found' })
  async file(
    @Call() context: CallContext,
    @Param('imageId') imageId: string,
    @Param('size') size: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    const result = await this.image.execute(context, { imageId, size });
    this.#logger.log({
      msg: 'storefront.view-logo-image-route',
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) {
      response.setHeader('Cache-Control', 'no-store');
      throw refusal(result.error, context, this.#logger);
    }
    response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return new StreamableFile(result.value.bytes, { type: result.value.contentType });
  }
}
