import {
  Body,
  Controller,
  Header,
  HttpCode,
  Logger,
  Post,
  Req,
  Res,
  applyDecorators,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import type { AccessDenied } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { clientAddressFrom } from '../../../platform/http/client-address';
import { clientOriginOf } from '../../../platform/rate-limit/client-origin';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import type { AddressSearchFailure } from '../application/use-cases/search-delivery-places.use-case';
import { FindDeliveryAddress } from '../application/use-cases/find-delivery-address.use-case';
import { FindDeliverySuburb } from '../application/use-cases/find-delivery-suburb.use-case';
import { KeepBuyerAddress } from '../application/use-cases/keep-buyer-address.use-case';
import { SearchDeliveryPlaces } from '../application/use-cases/search-delivery-places.use-case';
import {
  AddressTextRequest,
  FoundPlacesBody,
  MapPointBody,
  OneFoundPlaceBody,
  SearchPlacesRequest,
  placeBody,
} from './address-search.dto';
import { closedBody, refusal } from './http-answers';

/** What every route of the address search answers when it finds nothing to say. */
export const AddressSearchRefusals = () =>
  applyDecorators(
    ApiBadRequestResponse({ type: Object, description: 'validation.failed' }),
    ApiNotFoundResponse({
      type: Object,
      description: 'shipping.address-search-off: there is no search; the person types the address',
    }),
    ApiTooManyRequestsResponse({
      type: Object,
      description: 'shipping.address-search-throttled (details.retryAfterSeconds, Retry-After)',
    }),
    ApiServiceUnavailableResponse({
      type: Object,
      description: 'shipping.address-search-unavailable: the search service did not answer',
    }),
  );

/** The value of an answer; a refusal becomes the HTTP error, with `Retry-After` where it says so. */
export function answered<T>(
  result: Result<T, AccessDenied | AddressSearchFailure>,
  context: CallContext,
  response: Response,
  logger: Logger,
): T {
  if (result.ok) return result.value;
  const { error } = result;
  if (error.code === 'shipping.address-search-throttled') {
    response.setHeader('Retry-After', String(error.retryAfterSeconds));
  }
  throw refusal(error, context, logger);
}

/**
 * The address search of the buyer site: Deliver to, the address book and checkout. Every ask is a POST,
 * so what a person types never lands in an access log; no log line of ours holds it either.
 */
@ApiTags('shipping')
@RoutePopulation('customer')
@RateLimit('default')
@Controller('shipping/address-search')
export class AddressSearchController {
  readonly #logger = new Logger('AddressSearchController');

  constructor(
    private readonly search: SearchDeliveryPlaces,
    private readonly suburbAt: FindDeliverySuburb,
    private readonly addressAt: FindDeliveryAddress,
    private readonly keepAddress: KeepBuyerAddress,
  ) {}

  @Post('places')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Street addresses and suburbs matching what was typed' })
  @ApiOkResponse({ type: FoundPlacesBody })
  @AddressSearchRefusals()
  async places(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: SearchPlacesRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<FoundPlacesBody> {
    const malformed = closedBody(request, body, ['q', 'near']);
    if (malformed !== null) throw malformed;
    const result = await this.search.execute(context, {
      q: body.q,
      near: body.near,
      client: clientOf(request),
    });
    return { places: answered(result, context, response, this.#logger).map(placeBody) };
  }

  @Post('suburb')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'The suburb at a point; never its street address' })
  @ApiOkResponse({ type: OneFoundPlaceBody })
  @AddressSearchRefusals()
  async suburb(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: MapPointBody,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OneFoundPlaceBody> {
    const malformed = closedBody(request, body, ['lat', 'lng']);
    if (malformed !== null) throw malformed;
    const result = await this.suburbAt.execute(context, {
      point: body,
      client: clientOf(request),
    });
    return onePlace(answered(result, context, response, this.#logger));
  }

  @Post('address')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({ summary: 'The street address nearest to a point, for a signed-in buyer' })
  @ApiOkResponse({ type: OneFoundPlaceBody })
  @ApiUnauthorizedResponse({ type: Object, description: 'No session' })
  @AddressSearchRefusals()
  async address(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: MapPointBody,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OneFoundPlaceBody> {
    const malformed = closedBody(request, body, ['lat', 'lng']);
    if (malformed !== null) throw malformed;
    const result = await this.addressAt.execute(context, { point: body });
    return onePlace(answered(result, context, response, this.#logger));
  }

  @Post('keep')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({ summary: 'A picked address in the form that may be saved' })
  @ApiOkResponse({ type: OneFoundPlaceBody })
  @ApiUnauthorizedResponse({ type: Object, description: 'No session' })
  @AddressSearchRefusals()
  async keep(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: AddressTextRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OneFoundPlaceBody> {
    const malformed = closedBody(request, body, ['q']);
    if (malformed !== null) throw malformed;
    const result = await this.keepAddress.execute(context, { q: body.q });
    return onePlace(answered(result, context, response, this.#logger));
  }
}

const onePlace = (place: Parameters<typeof placeBody>[0] | null): OneFoundPlaceBody => ({
  place: place === null ? null : placeBody(place),
});

/** Whom an anonymous search is counted for; without an address, everybody without one together. */
const clientOf = (request: Request): string => clientOriginOf(clientAddressFrom(request)) ?? '';
