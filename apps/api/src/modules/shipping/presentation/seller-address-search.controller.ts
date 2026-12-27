import { Body, Controller, Get, Header, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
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
import { KeepSellerAddress } from '../application/use-cases/keep-seller-address.use-case';
import { SearchSellerStreets } from '../application/use-cases/search-seller-streets.use-case';
import { ViewSellerAddressSearch } from '../application/use-cases/view-seller-address-search.use-case';
import { AddressSearchRefusals, answered } from './address-search.controller';
import {
  AddressTextRequest,
  FoundStreetsBody,
  OneFoundStreetBody,
  SellerAddressSearchBody,
  streetBody,
} from './address-search.dto';
import { closedBody } from './http-answers';

/**
 * The address search of the seller setup (seller sign-up PR 1.6), for a signed-in seller, approved or
 * not, with limits per account. A POST, so what is typed never lands in an access log.
 */
@ApiTags('shipping')
@RoutePopulation('seller')
@ReadsSession()
@ApiUnauthorizedResponse({ type: Object, description: 'No session' })
@ApiForbiddenResponse({ type: Object, description: 'access.denied, or request.csrf' })
@Controller('shipping/seller-address-search')
export class SellerAddressSearchController {
  readonly #logger = new Logger('SellerAddressSearchController');

  constructor(
    private readonly view: ViewSellerAddressSearch,
    private readonly search: SearchSellerStreets,
    private readonly keepAddress: KeepSellerAddress,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Whether addresses can be searched' })
  @ApiOkResponse({ type: SellerAddressSearchBody })
  async state(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SellerAddressSearchBody> {
    const result = await this.view.execute(context, {});
    return { on: answered(result, context, response, this.#logger).on };
  }

  @Post('streets')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Street addresses matching what was typed' })
  @ApiOkResponse({ type: FoundStreetsBody })
  @AddressSearchRefusals()
  async streets(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: AddressTextRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<FoundStreetsBody> {
    const malformed = closedBody(request, body, ['q']);
    if (malformed !== null) throw malformed;
    const result = await this.search.execute(context, { q: body.q });
    return { places: answered(result, context, response, this.#logger).map(streetBody) };
  }

  @Post('keep')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'A picked address in the form that may be saved' })
  @ApiOkResponse({ type: OneFoundStreetBody })
  @AddressSearchRefusals()
  async keep(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: AddressTextRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OneFoundStreetBody> {
    const malformed = closedBody(request, body, ['q']);
    if (malformed !== null) throw malformed;
    const place = answered(
      await this.keepAddress.execute(context, { q: body.q }),
      context,
      response,
      this.#logger,
    );
    return { place: place === null ? null : streetBody(place) };
  }
}
