import { Controller, Get, Header, Logger } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { PublicPhotoTileQuery } from '../application/use-cases/public-photo-tile.use-case';
import { fail } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

export class PublicPhotoTileBody {
  @ApiProperty({
    type: String,
    nullable: true,
    example: '#FFFFFF',
    description: 'The studio background as #RRGGBB; null while the studio is off.',
  })
  backgroundHex!: string | null;
}

/**
 * The colour behind a photo on the buyer site's product tile (photo studio phase 3j). No session
 * is read; the Market is the request's. `no-store`: a changed setting shows on the next page.
 */
@ApiTags('catalog')
@RoutePopulation('customer')
@Controller('catalog/photo-tile')
export class PublicPhotoTileController {
  readonly #logger = new Logger('PublicPhotoTileController');

  constructor(private readonly tile: PublicPhotoTileQuery) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'The shop tile background (public)',
    description:
      'No session needed. The Photo studio background colour of the Market as #RRGGBB, so the tile ' +
      'behind a studio photo matches it; null while the studio is off. Nothing else of the settings.',
  })
  @ApiOkResponse({ type: PublicPhotoTileBody })
  @ApiTooManyRequestsResponse({ type: ApiErrorBody, description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'photo-tile.unavailable' })
  async read(@Call() context: CallContext): Promise<PublicPhotoTileBody> {
    const result = await this.tile.execute(context, {});
    if (result.ok) return { backgroundHex: result.value.backgroundHex };
    const denied = ACCESS_DENIED_STATUS[result.error.code as keyof typeof ACCESS_DENIED_STATUS];
    if (denied !== undefined) throw fail(denied, result.error.code);
    this.#logger.warn({
      msg: 'catalog.photo-tile-refused',
      code: result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    throw fail(503, 'photo-tile.unavailable');
  }
}
