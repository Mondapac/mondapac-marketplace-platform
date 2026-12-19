import { Controller, Get, Logger, Query, Res } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { ViewPublicStorefrontFooter } from '../application/use-cases/view-public-footer.use-case';
import { refusal } from './http-answers';

/** The footer the buyer site draws, for the buyer app. No session is read. */
@ApiTags('storefront')
@RoutePopulation('customer')
@Controller('storefront/footer')
export class PublicFooterController {
  readonly #logger = new Logger('PublicFooterController');

  constructor(private readonly view: ViewPublicStorefrontFooter) {}

  @Get()
  @RateLimit('public-catalogue')
  @ApiOperation({
    summary: 'The storefront footer (public)',
    description:
      'No session needed. The published footer (version 0: the built-in one): the trust bar items ' +
      'that are shown, the about text, which contact lines show, the link columns with only the ' +
      'shown links whose page is live (each with the address the app opens; `external` opens in a ' +
      'new tab) and the bottom bar. With a Published `language`, each text with a Reviewed ' +
      'translation answers it (`language` names it). The support email, social links, company ' +
      'line and logo come from their own routes. Not cacheable here (`no-store`); the buyer app ' +
      'caches it with its other public settings and draws its built-in footer on any error.',
  })
  @ApiQuery({ name: 'language', required: false, description: 'A language code, e.g. fa.' })
  @ApiOkResponse({
    description: '{ version, language, trustBar, about, contact, columns, bottomBar }',
  })
  @ApiServiceUnavailableResponse({ type: Object, description: 'access.unavailable' })
  async read(
    @Call() context: CallContext,
    @Query('language') language: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, { language });
    this.#logger.log({
      msg: 'storefront.view-public-footer-route',
      outcome: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
