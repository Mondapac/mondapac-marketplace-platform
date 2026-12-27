import { Controller, Get, Header, Logger } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { ViewBuyerMapKey } from '../application/use-cases/view-buyer-map-key.use-case';
import { refusal } from './http-answers';

export class BuyerMapKeyBody {
  @ApiProperty({
    enum: ['panel', 'server', 'off'],
    description:
      '`panel`: use `token` and `style`; `server`: nothing was ever saved, use the site\u2019s own ' +
      'configuration; `off`: no street map, whatever the site\u2019s configuration holds.',
  })
  state!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'A public (pk.) Mapbox token, never a secret one; null unless `panel`.',
  })
  token!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'mapbox://styles/mapbox/streets-v12' })
  style!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'au',
    description:
      'The country the address search looks in (`shipping/address-search`); null when there is no search.',
  })
  searchCountry!: string | null;
}

/**
 * What the buyer site's Deliver to map runs on, for the site's server (it writes the page's security
 * policy and hands the token to the map). Answered from memory; `no-store`, so a token that was taken
 * away is gone at the next question.
 */
@ApiTags('shipping')
@RoutePopulation('customer')
@RateLimit('default')
@Controller('shipping/map-key')
export class BuyerMapKeyController {
  readonly #logger = new Logger('BuyerMapKeyController');

  constructor(private readonly view: ViewBuyerMapKey) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'The public map token and style of the buyer site, and whether addresses can be searched',
  })
  @ApiOkResponse({ type: BuyerMapKeyBody })
  async read(@Call() context: CallContext): Promise<BuyerMapKeyBody> {
    const result = await this.view.execute(context, {});
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    const { map, searchCountry } = result.value;
    return map.state === 'panel'
      ? { state: map.state, token: map.token, style: map.style, searchCountry }
      : { state: map.state, token: null, style: null, searchCountry };
  }
}
