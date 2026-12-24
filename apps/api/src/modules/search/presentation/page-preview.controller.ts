import { Body, Controller, Header, HttpCode, Logger, Post, Req } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiServiceUnavailableResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { ViewPagePreview } from '../application/use-cases/view-page-preview.use-case';
import { fail } from './shelf-request';
import { showcaseBody } from './showcase.dto';

/**
 * The buyer site's read of a page preview (page editor design v5 section 6, PR 1.1): the site's
 * preview route sends the one-time token an admin's Preview window opened it with, and draws what
 * this answers. No session (the Market's anonymous actor): the token is the only credential and
 * is spent by this read. The token is in the body, never in a URL the API logs; `no-store`.
 */
@ApiTags('search')
@RoutePopulation('customer')
@Controller('search')
export class PagePreviewController {
  readonly #logger = new Logger('PagePreviewController');

  constructor(private readonly view: ViewPagePreview) {}

  @Post('page-preview')
  // Anonymous and it writes (the token is spent): its own per-client limit, the class of the
  // showcases read it builds the same showcases as (Hassan, PR 2097 review better 1).
  @RateLimit('public-showcases')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Spend a page preview link and read its page version (buyer site server)',
    description:
      'Body: `{ token }`, the one-time token of an admin page preview (storefront). Answers the ' +
      'page version in the public page shape (`page`), its showcases built like ' +
      '`GET search/showcases` but never cached and with never-published drafts built from their ' +
      'draft (`showcases`), and `notes` and `sliderNotes` on the showcases and sliders buyers do ' +
      'not see now. A malformed, ' +
      'unknown, spent or expired token, or one whose admin no longer holds the session and the ' +
      'permission, is 404 search.preview-invalid, all alike; the token is spent by the first read.',
  })
  @ApiBody({ schema: { type: 'object', properties: { token: { type: 'string' } } } })
  @ApiOkResponse({ schema: { type: 'object' } })
  @ApiBadRequestResponse({ description: 'validation.failed' })
  @ApiNotFoundResponse({ description: 'search.preview-invalid' })
  @ApiServiceUnavailableResponse({ description: 'search.unavailable' })
  async read(@Call() context: CallContext, @Req() request: Request, @Body() body: unknown) {
    if (request.is('application/json') !== 'application/json') {
      throw fail(415, 'request.body-unsupported');
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw fail(400, 'validation.failed', { fields: [{ path: '', code: 'type' }] });
    }
    const unknown = Object.keys(body).filter((key) => key !== 'token');
    if (unknown.length > 0) {
      throw fail(400, 'validation.failed', {
        fields: unknown
          .sort()
          .slice(0, 10)
          .map(() => ({ path: '', code: 'unknown-field' })),
      });
    }
    const result = await this.view.execute(context, { token: (body as { token?: unknown }).token });
    this.#logger.log({
      msg: 'search.page-preview-route',
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) {
      if (result.error.code === 'search.preview-invalid') throw fail(404, result.error.code);
      if (result.error.code === 'search.unavailable') throw fail(503, result.error.code);
      throw fail(403, result.error.code);
    }
    const { page, showcases, notes, sliderNotes, version } = result.value;
    return {
      version,
      // The public page answer's shape, so the site reads it with the same parsers.
      page: {
        kind: 'page',
        page: {
          kind: page.kind,
          key: page.key,
          slug: page.slug,
          templateKey: page.templateKey,
          title: page.title,
          seo: page.seo,
          linked: page.linked,
          versionNo: page.versionNo,
          publishedAt: page.publishedAt?.toString() ?? null,
          slots: page.slots,
          layout: page.layout,
          sliders: page.sliders,
          // `draft`: buyers do not see this program now.
          programs: page.programs,
        },
      },
      showcases: {
        now: showcases.now.toString(),
        timeZone: showcases.timeZone,
        showcases: showcases.showcases.map(showcaseBody),
      },
      notes: notes.map((note) => ({
        id: note.id,
        name: note.name,
        status: note.status,
        shown: note.shown,
      })),
      sliderNotes: sliderNotes.map(({ id, name, status, shown }) => ({ id, name, status, shown })),
    };
  }
}
