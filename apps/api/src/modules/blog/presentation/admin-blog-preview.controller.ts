import { Body, Controller, HttpCode, Logger, Param, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProperty,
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
import { StartBlogPostPreview } from '../application/use-cases/start-post-preview.use-case';
import { VERSION_STATES } from '../domain/lifecycle';
import { closedBody, refusal } from './http-answers';

const ERROR = { type: Object };

export class PostPreviewRequest {
  @ApiProperty({
    enum: ['open', 'live'],
    required: false,
    description:
      'Which version to show: the open one (draft, in review, returned or approved) or the live ' +
      'one. Send this or versionId, not both.',
  })
  version?: string;

  @ApiProperty({ required: false, description: 'Any version of this post, by its id.' })
  versionId?: string;
}

export class PostPreviewBody {
  @ApiProperty({
    description:
      'The buyer-site address of the preview, carrying the one-time token: open it once, in a new ' +
      'tab. Never stored or logged.',
  })
  url!: string;

  @ApiProperty({
    description: 'When the link stops working (ISO 8601), 15 minutes after it is made.',
  })
  expiresAt!: string;

  @ApiProperty({ enum: VERSION_STATES })
  versionState!: string;

  @ApiProperty()
  versionNo!: number;
}

/**
 * The post editor's Preview (blog upgrade PR 4.5): an admin takes a one-time link to the buyer site
 * that shows one version of a post. A thin adapter; the answer is `no-store` and the link is never
 * logged.
 */
@ApiTags('blog')
@RoutePopulation('admin')
@ReadsSession()
@Controller('blog/admin/posts')
export class AdminBlogPreviewController {
  readonly #logger = new Logger('AdminBlogPreviewController');

  constructor(private readonly start: StartBlogPostPreview) {}

  @Post(':id/preview')
  @HttpCode(200)
  @ApiOperation({
    summary: 'A one-time preview link of a post version (admin)',
    description:
      'Needs blog.post.read. Valid 15 minutes, for this post, this version and this Market, and ' +
      "spent by the buyer site's first read; the admin's session and permission are checked again " +
      'then. Audited (no token).',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: PostPreviewRequest })
  @ApiOkResponse({ type: PostPreviewBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'blog.post-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'blog.preview-not-available (the post has no such version)',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'blog.preview-unavailable (the Market lists no buyer-site origin)',
  })
  async create(
    @Call() context: CallContext,
    @Param('id') post: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['version', 'versionId']);
    if (invalid !== null) throw invalid;
    const result = await this.start.execute(context, { post, body });
    this.#logger.log({
      msg: 'blog.start-post-preview-route',
      outcome: result.ok ? 'started' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    const value = result.value;
    return {
      url: value.url,
      expiresAt: value.expiresAt.toString(),
      versionState: value.versionState,
      versionNo: value.versionNo,
    };
  }
}
