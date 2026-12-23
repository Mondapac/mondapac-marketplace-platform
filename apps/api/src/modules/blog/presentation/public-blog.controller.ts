import { Controller, Get, Logger, Param, Query, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiGoneResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { ListLinkedBlogPosts } from '../application/use-cases/view-linked-posts.use-case';
import { ListPublishedBlogPosts } from '../application/use-cases/view-published-posts.use-case';
import { ViewPublicBlogCategory } from '../application/use-cases/view-public-category.use-case';
import { ViewPublicBlogTag } from '../application/use-cases/view-public-tag.use-case';
import { ViewPublicBlogTaxonomy } from '../application/use-cases/view-public-taxonomy.use-case';
import { ViewPublishedBlogPost } from '../application/use-cases/view-published-post.use-case';
import { ViewUpcomingBlogEvents } from '../application/use-cases/view-upcoming-events.use-case';
import { plain, refusal } from './http-answers';

const ERROR = { type: Object };
const BODY = { type: Object };

/**
 * The blog for buyers. No session is read: the actor is the Market's anonymous actor and the Market
 * is the request's. Only the live version of a published post is answered. Not cacheable yet
 * (`no-store`), like every other public route.
 */
@ApiTags('blog')
@RoutePopulation('customer')
@Controller('blog')
export class PublicBlogController {
  readonly #logger = new Logger('PublicBlogController');

  constructor(
    private readonly posts: ListPublishedBlogPosts,
    private readonly post: ViewPublishedBlogPost,
    private readonly events: ViewUpcomingBlogEvents,
    private readonly taxonomy: ViewPublicBlogTaxonomy,
    private readonly category: ViewPublicBlogCategory,
    private readonly tag: ViewPublicBlogTag,
    private readonly linked: ListLinkedBlogPosts,
  ) {}

  private answer<T>(
    msg: string,
    context: CallContext,
    result: Result<T, { readonly code: string } & Record<string, unknown>>,
  ): unknown {
    this.#logger.log({
      msg,
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return plain(result.value);
  }

  @Get('posts')
  @ApiOperation({
    summary: 'The live posts of the Market (public)',
    description:
      "No session needed. Newest first, the featured post first, paged by the Market's page size. " +
      'Filters: kind (product, brand, event, news), category (a category address: the category, the ' +
      'categories merged into it and its subcategories on the site), tag (a tag address: the tag and ' +
      'the tags merged into it), page, locale (names of categories and tags). An old or merged ' +
      'address filters by where it lives now; a hidden or archived one gives an empty page. Each ' +
      'card names its category and tags as the site shows them (merge targets, hidden ones left out).',
  })
  @ApiQuery({ name: 'locale', required: false })
  @ApiQuery({ name: 'kind', required: false })
  @ApiQuery({ name: 'category', required: false })
  @ApiQuery({ name: 'tag', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiOkResponse(BODY)
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  async list(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'blog.list-published-route',
      context,
      await this.posts.execute(context, { query: request.query }),
    );
  }

  @Get('linked-posts')
  @ApiOperation({
    summary: 'The posts that link a product or a brand (public)',
    description:
      'No session needed. "From the blog" on the buyer site\'s product and brand pages: the newest ' +
      'live posts whose live version links the product (product=<id>) or the brand (brand=<the ' +
      'brand page address>; catalog names the active brand), exactly one of them, at most three, ' +
      'the featured post first. { items } of list cards; nothing linked, or no active brand at ' +
      'that address, answers no items.',
  })
  @ApiQuery({ name: 'product', required: false })
  @ApiQuery({ name: 'brand', required: false })
  @ApiQuery({ name: 'locale', required: false })
  @ApiOkResponse(BODY)
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  async linkedPosts(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'blog.linked-posts-route',
      context,
      await this.linked.execute(context, { query: request.query }),
    );
  }

  @Get('events/upcoming')
  @ApiOperation({
    summary: 'The upcoming events (public)',
    description: 'No session needed. Live event posts that have not ended, soonest first.',
  })
  @ApiQuery({ name: 'locale', required: false })
  @ApiOkResponse(BODY)
  async upcoming(
    @Call() context: CallContext,
    @Query('locale') locale: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'blog.upcoming-events-route',
      context,
      await this.events.execute(context, { locale }),
    );
  }

  @Get('taxonomy')
  @ApiOperation({
    summary: 'The categories and tags (public)',
    description:
      "No session needed. Names in the asked locale, or the Market's default. The categories on the " +
      'site (active, shown, a subcategory with its parent shown too) by position, with parentId and ' +
      'counts of distinct live posts (posts, postsWithSubcategories); the tags neither merged nor ' +
      'hidden, by name, with posts.',
  })
  @ApiQuery({ name: 'locale', required: false })
  @ApiOkResponse(BODY)
  async categories(
    @Call() context: CallContext,
    @Query('locale') locale: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'blog.public-taxonomy-route',
      context,
      await this.taxonomy.execute(context, { locale }),
    );
  }

  @Get('categories/:slug')
  @ApiOperation({
    summary: 'One category page by its address (public)',
    description:
      'No session needed. { kind: "category", category } for a category on the site (texts, cover, ' +
      'parent, subcategories on the site, counts); { kind: "redirect", slug } for a merged ' +
      "category's or an old address (the buyer app sends the reader there). Hidden, hidden by its " +
      'parent, archived or unknown: 404.',
  })
  @ApiParam({ name: 'slug' })
  @ApiQuery({ name: 'locale', required: false })
  @ApiOkResponse(BODY)
  @ApiNotFoundResponse({ ...ERROR, description: 'blog.not-found' })
  async categoryPage(
    @Call() context: CallContext,
    @Param('slug') slug: string,
    @Query('locale') locale: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'blog.public-category-route',
      context,
      await this.category.execute(context, { slug, locale }),
    );
  }

  @Get('tags/:slug')
  @ApiOperation({
    summary: 'One tag page by its address (public)',
    description:
      'No session needed. { kind: "tag", tag } for a tag on the site (name, description, distinct ' +
      'live posts, noindex: true); { kind: "redirect", slug } for a merged tag\'s or an old address. ' +
      'Hidden or unknown: 404.',
  })
  @ApiParam({ name: 'slug' })
  @ApiQuery({ name: 'locale', required: false })
  @ApiOkResponse(BODY)
  @ApiNotFoundResponse({ ...ERROR, description: 'blog.not-found' })
  async tagPage(
    @Call() context: CallContext,
    @Param('slug') slug: string,
    @Query('locale') locale: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'blog.public-tag-route',
      context,
      await this.tag.execute(context, { slug, locale }),
    );
  }

  @Get('posts/:slug')
  @ApiOperation({
    summary: 'One live post by its address (public)',
    description:
      'No session needed. { kind: "post", post } for a live post; { kind: "redirect", slug } for an ' +
      'old address (the buyer app sends the reader to the new one). A post that was on the site and ' +
      'was taken off or archived answers 410; an unknown address, 404.',
  })
  @ApiParam({ name: 'slug' })
  @ApiQuery({ name: 'locale', required: false })
  @ApiOkResponse(BODY)
  @ApiNotFoundResponse({ ...ERROR, description: 'blog.not-found' })
  @ApiGoneResponse({ ...ERROR, description: 'blog.gone' })
  async one(
    @Call() context: CallContext,
    @Param('slug') slug: string,
    @Query('locale') locale: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'blog.view-published-post-route',
      context,
      await this.post.execute(context, { slug, locale }),
    );
  }
}
