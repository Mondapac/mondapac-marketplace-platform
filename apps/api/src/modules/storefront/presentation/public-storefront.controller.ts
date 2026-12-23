import { Controller, Get, Logger, Param, Query, Res } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiBadRequestResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import type {
  PublicFailure,
  PublishedAnswer,
} from '../application/use-cases/view-published-page.use-case';
import { ViewPublishedLandingPage } from '../application/use-cases/view-published-landing-page.use-case';
import { ViewPublishedStorefrontNavigation } from '../application/use-cases/view-published-navigation.use-case';
import { ViewPublishedStorefrontPage } from '../application/use-cases/view-published-page.use-case';
import { ViewPublishedStorefrontPopup } from '../application/use-cases/view-published-popup.use-case';
import { ViewPublishedStorefrontSlides } from '../application/use-cases/view-published-slides.use-case';
import { refusal } from './http-answers';
import { PublishedSlidesBody, publishedSlidesBody } from './public-slide.dto';
import { PublishedPopupAnswerBody, publishedPopupBody } from './popup.dto';
import { PublishedBody, publishedBody } from './storefront.dto';

const ERROR = { type: Object };

/**
 * The published storefront layouts, for the buyer app. No session is read: the actor is the
 * Market's anonymous actor and the Market is the request's. Only published (or approved)
 * versions are answered; product, category and seller data come from their own routes. Not
 * cacheable yet (`no-store`), like every other public route.
 */
@ApiTags('storefront')
@RoutePopulation('customer')
@Controller('storefront')
export class PublicStorefrontController {
  readonly #logger = new Logger('PublicStorefrontController');

  constructor(
    private readonly page: ViewPublishedStorefrontPage,
    private readonly landing: ViewPublishedLandingPage,
    private readonly navigation: ViewPublishedStorefrontNavigation,
    private readonly slides: ViewPublishedStorefrontSlides,
    private readonly popup: ViewPublishedStorefrontPopup,
  ) {}

  private answer(
    msg: string,
    context: CallContext,
    result: Result<PublishedAnswer, PublicFailure | { readonly code: string }>,
  ) {
    this.#logger.log({
      msg,
      outcome: result.ok ? result.value.kind : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return publishedBody(result.value);
  }

  @Get('pages/:key')
  @ApiOperation({
    summary: 'The published layout of a system page (public)',
    description:
      'No session needed. key is a system page (home, offers, express, category, search, product, ' +
      'sellers, seller, cart, ...). A page never published answers its template defaults (versionNo null). ' +
      'An information page (help, about, terms, ...) or the home page read with a Published language answers its ' +
      'Reviewed translations in place of the English, text by text (language names it); any other ' +
      'language, or none, answers the texts as written.',
  })
  @ApiParam({ name: 'key' })
  @ApiQuery({ name: 'language', required: false, description: 'A language code, e.g. fa.' })
  @ApiQuery({
    name: 'category',
    required: false,
    description:
      'For key category: the address of the category drawn, so slides limited to some categories ' +
      'are kept only on theirs (and the ones below).',
  })
  @ApiQuery({
    name: 'seller',
    required: false,
    description: 'For key seller: the address of the store drawn, for slides limited to stores.',
  })
  @ApiOkResponse({ type: PublishedBody })
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.page-not-found' })
  async systemPage(
    @Call() context: CallContext,
    @Param('key') key: string,
    @Query('language') language: string | undefined,
    @Query('category') category: string | undefined,
    @Query('seller') seller: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'storefront.view-published-page-route',
      context,
      await this.page.execute(context, { key, language, category, seller }),
    );
  }

  @Get('landing/:slug')
  @ApiOperation({
    summary: 'A live landing page at /l/<slug> (public)',
    description:
      'No session needed. kind page: the published layout, its texts and section titles in the ' +
      'language asked for where a Reviewed translation exists. kind redirect: an old or archived ' +
      'slug; the buyer app sends the buyer to `to`.',
  })
  @ApiParam({ name: 'slug' })
  @ApiQuery({ name: 'language', required: false, description: 'A language code, e.g. fa.' })
  @ApiOkResponse({ type: PublishedBody })
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.page-not-found' })
  async landingPage(
    @Call() context: CallContext,
    @Param('slug') slug: string,
    @Query('language') language: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'storefront.view-published-landing-page-route',
      context,
      await this.landing.execute(context, { slug, language }),
    );
  }

  @Get('navigation')
  @ApiOperation({
    summary: 'The approved navigation (public)',
    description:
      'No session needed. Slots rail and drawer-categories; empty until a platform ' +
      'admin approves a navigation. A rail entry is { label, icon?, href }: href is the ready site path, and an entry ' +
      'that leads nowhere now (hidden or empty category, landing page not live, page not built yet) is left out. The Browse products button and the mobile bottom bar are fixed in the app.',
  })
  @ApiOkResponse({ type: PublishedBody })
  async navigationLayout(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'storefront.view-published-navigation-route',
      context,
      await this.navigation.execute(context, {}),
    );
  }

  @Get('slides')
  @ApiOperation({
    summary: 'The live slides of a slider position (public)',
    description:
      'No session needed. Only approved slides of the request Market that are inside their window, ' +
      'whose scope covers the page asked for and whose link target is alive (a suspended seller or ' +
      'a dead link drops the slide), sorted and capped per position. `Cache-Control: public, ' +
      'max-age` is at most 60 and never past `nextChangeAt`; the answer varies by `X-Market-Id`.',
  })
  @ApiQuery({ name: 'position', description: 'home.hero, home.mid, category.top, ...' })
  @ApiQuery({ name: 'category', required: false })
  @ApiQuery({ name: 'product', required: false })
  @ApiQuery({ name: 'seller', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiOkResponse({ type: PublishedSlidesBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  async publishedSlides(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.vary('X-Market-Id');
    const result = await this.slides.execute(context, query);
    this.#logger.log({
      msg: 'storefront.view-published-slides-route',
      outcome: result.ok ? `${result.value.slides.length}` : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) {
      response.setHeader('Cache-Control', 'no-store');
      throw refusal(result.error, context, this.#logger);
    }
    response.setHeader(
      'Cache-Control',
      result.value.maxAgeSeconds > 0 ? `public, max-age=${result.value.maxAgeSeconds}` : 'no-store',
    );
    return publishedSlidesBody(result.value);
  }

  @Get('popup')
  @ApiOperation({
    summary: 'The popup to show on a page, if any (public)',
    description:
      'No session needed. At most one popup: approved, inside its window, its device, delivery area ' +
      "and page rules meet the request. The answer carries the popup's timing rules; the browser " +
      'keeps what it has seen (key mp-popup:<id>). Cart, checkout, sign-in, account and legal pages ' +
      'have no page kind, so they never get a popup. `Cache-Control: public, max-age` is at most 60 ' +
      'and never past `nextChangeAt`; the answer varies by `X-Market-Id`.',
  })
  @ApiQuery({ name: 'page', enum: ['home', 'category', 'product', 'seller', 'landing'] })
  @ApiQuery({
    name: 'id',
    required: false,
    description: 'The entity id of the page; none for home.',
  })
  @ApiQuery({ name: 'device', enum: ['desktop', 'mobile'] })
  @ApiQuery({ name: 'area', required: false, description: 'The delivery area the buyer chose.' })
  @ApiOkResponse({ type: PublishedPopupAnswerBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  async publishedPopup(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.vary('X-Market-Id');
    const result = await this.popup.execute(context, query);
    this.#logger.log({
      msg: 'storefront.view-published-popup-route',
      outcome: result.ok ? (result.value.popup === null ? 'none' : 'popup') : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) {
      response.setHeader('Cache-Control', 'no-store');
      throw refusal(result.error, context, this.#logger);
    }
    response.setHeader(
      'Cache-Control',
      result.value.maxAgeSeconds > 0 ? `public, max-age=${result.value.maxAgeSeconds}` : 'no-store',
    );
    return publishedPopupBody(result.value);
  }
}
