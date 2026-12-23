import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiProduces,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { EXPORT_FORMATS, writeChunks } from '../../../platform/list-export';
import { CreateBlogTag } from '../application/use-cases/create-tag.use-case';
import { CreateBlogTagInline } from '../application/use-cases/create-tag-inline.use-case';
import { DeleteBlogTag } from '../application/use-cases/delete-tag.use-case';
import { DeleteBlogTags } from '../application/use-cases/delete-tags.use-case';
import { ExportBlogTags } from '../application/use-cases/export-tags.use-case';
import { FindSimilarBlogTags } from '../application/use-cases/similar-tags.use-case';
import { HideBlogTags } from '../application/use-cases/hide-tags.use-case';
import { ListBlogTags } from '../application/use-cases/list-tags.use-case';
import { MergeBlogTags } from '../application/use-cases/merge-tags.use-case';
import { PickBlogTags } from '../application/use-cases/pick-tags.use-case';
import { PreviewBlogTagMerge } from '../application/use-cases/preview-tag-merge.use-case';
import { UnmergeBlogTag } from '../application/use-cases/unmerge-tag.use-case';
import { UpdateBlogTag } from '../application/use-cases/update-tag.use-case';
import { ViewBlogTag } from '../application/use-cases/view-tag.use-case';
import { closedBody, plain, refusal } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const BODY = { type: Object };
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const FORBIDDEN = { ...ERROR, description: 'access.denied or request.csrf' };
const READ_FORBIDDEN = { ...ERROR, description: 'access.denied' };
const BAD = { ...ERROR, description: 'validation.failed (details.fields)' };
const NOT_FOUND = { ...ERROR, description: 'blog.tag-not-found' };

/**
 * The tags of the blog, for admins (blog upgrade PR 1.2): the Tags super list and its export, one
 * tag, the editor's picker, similar names, create (Tags page, or inline from the post editor by any
 * writer), rename, the Hidden switch, merge with its preview and Undo, and delete (one or many).
 * Thin adapters: each use case does its work behind its gate. Unsafe requests carry a session
 * cookie, so the Origin and Sec-Fetch-Site checks and the CSRF token apply as on every admin route.
 * Every answer is `Cache-Control: no-store`.
 */
@ApiTags('blog')
@RoutePopulation('admin')
@ReadsSession()
@Controller('blog/admin/taxonomy/tags')
export class AdminBlogTagsController {
  readonly #logger = new Logger('AdminBlogTagsController');

  constructor(
    private readonly list: ListBlogTags,
    private readonly view: ViewBlogTag,
    private readonly exportTags: ExportBlogTags,
    private readonly pick: PickBlogTags,
    private readonly similar: FindSimilarBlogTags,
    private readonly create: CreateBlogTag,
    private readonly createInline: CreateBlogTagInline,
    private readonly update: UpdateBlogTag,
    private readonly hide: HideBlogTags,
    private readonly preview: PreviewBlogTagMerge,
    private readonly merge: MergeBlogTags,
    private readonly unmerge: UnmergeBlogTag,
    private readonly deleteOne: DeleteBlogTag,
    private readonly deleteMany: DeleteBlogTags,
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

  private body(request: Request, body: unknown, keys: readonly string[]): void {
    const invalid = closedBody(request, body, keys);
    if (invalid !== null) throw invalid;
  }

  @Get()
  @ApiOperation({
    summary: 'The tags of the Market (the Tags super list, admin)',
    description:
      'Needs blog.post.read. q (part of a name in any language or of the slug, at most 100 ' +
      'characters; never echoed); filter: comma-separated chips unused (not on any live or open ' +
      'version), deletable (no version ever named it), missing-translation, merged, hidden (they ' +
      'combine; merged tags show only with the merged chip); the filter panel: visibility ' +
      '(shown or hidden), use (on-posts or not-on-posts), missing (a language code: no name in ' +
      'it); sort name (default, A to Z), posts or last-used (most first; never used last), ' +
      'direction; page and pageSize (default 25, at most 100); paging pages (default) or ' +
      'prev-next (no total). Each row: names, descriptions, hidden, state, mergedIntoId, mergedIntoName, distinct ' +
      'counts (live, all) over the merge set, lastUsedAt, notOnAnyPost, deletable, missingLocales ' +
      'and similarTo. Answers the chip counts (and all) over what the search and the filter panel ' +
      'keep, total, hasNext and the Market languages. An unknown key is refused.',
  })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'filter', required: false })
  @ApiQuery({ name: 'visibility', required: false, enum: ['shown', 'hidden'] })
  @ApiQuery({ name: 'use', required: false, enum: ['on-posts', 'not-on-posts'] })
  @ApiQuery({ name: 'missing', required: false })
  @ApiQuery({ name: 'paging', required: false, enum: ['pages', 'prev-next'] })
  @ApiQuery({ name: 'sort', required: false })
  @ApiQuery({ name: 'direction', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiOkResponse(BODY)
  @ApiBadRequestResponse(BAD)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(READ_FORBIDDEN)
  async index(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'blog.list-tags-route',
      context,
      await this.list.execute(context, { query: request.query }),
    );
  }

  @Get('export')
  @ApiOperation({
    summary: 'The Tags list as a CSV or XLSX file (admin)',
    description:
      'Needs blog.post.read. `format` csv (default) or xlsx. The tags are `ids` ' +
      '(comma-separated, at most 200; an id that is not a tag of the Market refuses the whole ' +
      'file as not found) or the q, filter, visibility, use, missing and sort of the list. Columns: id, name, slug, posts ' +
      'on site, posts, languages, missing languages, hidden, merged into, can be deleted, last ' +
      'used. No description is written; names are text (a CSV cell that starts like a formula ' +
      'is guarded). An unknown key is refused.',
  })
  @ApiQuery({ name: 'format', required: false, enum: EXPORT_FORMATS })
  @ApiQuery({ name: 'ids', required: false })
  @ApiProduces('text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @ApiOkResponse({ description: 'blog-tags-<date>.csv or blog-tags-<date>.xlsx, as an attachment' })
  @ApiBadRequestResponse(BAD)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(READ_FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large (details.max, total)' })
  async download(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.exportTags.execute(context, { query: request.query });
    this.#logger.log({
      msg: 'blog.export-tags-route',
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) {
      const error = refusal(result.error, context, this.#logger);
      response
        .status(error.getStatus())
        .setHeader('Cache-Control', 'no-store')
        .json(error.getResponse());
      return;
    }
    const { filename, contentType, chunks } = result.value;
    response.status(200);
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await writeChunks(response, chunks);
    } catch {
      // The status line is gone: end the connection, so the client sees a failed download.
      this.#logger.warn({
        msg: 'blog.export-tags-route',
        code: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
    }
  }

  @Get('pick')
  @ApiOperation({
    summary: "The post editor's tag picker (admin)",
    description:
      'Needs blog.post.read. q (at most 100 characters) searches every name and the slug; ids ' +
      "(comma-separated, at most 10: the post's tags) are left out of the matches and answered " +
      'as picked. Answers { matches (at most 8, not merged, not hidden), exact (a merged one ' +
      'answers its successor), similar (at most 3, when no exact), picked }, each with posts.',
  })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiOkResponse(BODY)
  @ApiBadRequestResponse(BAD)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(READ_FORBIDDEN)
  async picker(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'blog.pick-tags-route',
      context,
      await this.pick.execute(context, { query: request.query }),
    );
  }

  @Get('similar')
  @ApiOperation({
    summary: 'Tags that look like a name (admin)',
    description:
      'Needs blog.post.read. name (required, at most 100 characters); except (a tag id, for a ' +
      'rename). Active tags with the same letters (a plural s ignored) or one name inside the ' +
      'other, most used first, at most 5.',
  })
  @ApiQuery({ name: 'name', required: true })
  @ApiQuery({ name: 'except', required: false })
  @ApiOkResponse(BODY)
  @ApiBadRequestResponse(BAD)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(READ_FORBIDDEN)
  async lookAlikes(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'blog.similar-tags-route',
      context,
      await this.similar.execute(context, { query: request.query }),
    );
  }

  @Get('merge-preview')
  @ApiOperation({
    summary: 'What a merge of tags would give (admin)',
    description:
      'Needs blog.post.read. targetId and sourceIds (comma-separated, 1 to 50). Answers the ' +
      'distinct posts of the merged set { live, all } and overlap: posts that had more than one ' +
      'of the tags (shown once). The same refusals as the merge.',
  })
  @ApiQuery({ name: 'targetId', required: true })
  @ApiQuery({ name: 'sourceIds', required: true })
  @ApiOkResponse(BODY)
  @ApiBadRequestResponse(BAD)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(READ_FORBIDDEN)
  @ApiConflictResponse({ ...ERROR, description: 'blog.tag-not-active' })
  async mergePreview(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'blog.preview-tag-merge-route',
      context,
      await this.preview.execute(context, { query: request.query }),
    );
  }

  @Get(':tag')
  @ApiOperation({
    summary: 'One tag (admin)',
    description: 'Needs blog.post.read. The row of the Tags list, for its side panel.',
  })
  @ApiOkResponse(BODY)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(READ_FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  async one(
    @Call() context: CallContext,
    @Param('tag') tag: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer('blog.view-tag-route', context, await this.view.execute(context, { tag }));
  }

  @Post()
  @ApiOperation({
    summary: 'Create a tag from the Tags page (admin)',
    description:
      'Needs blog.taxonomy.edit. Body { name } or { names: { locale: name } } (the Market default ' +
      'language required), with slug and descriptions { locale: text } optional; the address is ' +
      "made from the default name when not given, and must be no tag's address or old address. " +
      'Blocked words are refused. Audited (source tags-page).',
  })
  @ApiHeader(CSRF)
  @ApiBody(BODY)
  @ApiCreatedResponse(BODY)
  @ApiBadRequestResponse(BAD)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiConflictResponse({ ...ERROR, description: 'blog.tag-slug-taken' })
  async post(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    this.body(request, body, ['name', 'names', 'slug', 'descriptions']);
    return this.answer(
      'blog.create-tag-route',
      context,
      await this.create.execute(context, { body }),
    );
  }

  @Post('inline')
  @ApiOperation({
    summary: 'Create a tag from the post editor (admin)',
    description:
      'Needs blog.post.edit: any writer may make a tag while writing (john, 23 Dec 2026), after ' +
      'the picker showed similar names. Body { name }; the address is made from it. Blocked ' +
      'words are refused. Answers the tag as the picker shows it. Audited (source editor).',
  })
  @ApiHeader(CSRF)
  @ApiBody(BODY)
  @ApiCreatedResponse(BODY)
  @ApiBadRequestResponse(BAD)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiConflictResponse({ ...ERROR, description: 'blog.tag-slug-taken' })
  async postInline(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    this.body(request, body, ['name']);
    return this.answer(
      'blog.create-tag-inline-route',
      context,
      await this.createInline.execute(context, { body }),
    );
  }

  @Post('hidden')
  @HttpCode(200)
  @ApiOperation({
    summary: 'The Hidden switch of one tag or many (admin)',
    description:
      'Needs blog.taxonomy.edit. Body { ids: [id] (1 to 200), hidden }. A merged tag or an id ' +
      'that is no tag of the Market is skipped with its reason. Answers { changed, skipped }. ' +
      'Audited per tag that changed.',
  })
  @ApiHeader(CSRF)
  @ApiBody(BODY)
  @ApiOkResponse(BODY)
  @ApiBadRequestResponse(BAD)
  @ApiForbiddenResponse(FORBIDDEN)
  async hidden(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    this.body(request, body, ['ids', 'hidden']);
    return this.answer('blog.hide-tags-route', context, await this.hide.execute(context, { body }));
  }

  @Post('merge')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Merge tags into one (admin)',
    description:
      'Needs blog.taxonomy.edit. Body { targetId, sourceIds: [id] } (1 to 50). The sources show ' +
      'their posts under the target and their addresses lead to it; earlier merges into a ' +
      'source now point at the target (one step). Versions are not changed. Answers the target. ' +
      'Audited per source.',
  })
  @ApiHeader(CSRF)
  @ApiBody(BODY)
  @ApiOkResponse(BODY)
  @ApiBadRequestResponse(BAD)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiConflictResponse({ ...ERROR, description: 'blog.tag-not-active' })
  async mergeTags(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    this.body(request, body, ['targetId', 'sourceIds']);
    return this.answer(
      'blog.merge-tags-route',
      context,
      await this.merge.execute(context, { body }),
    );
  }

  @Post('delete')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Delete tags (admin, bulk)',
    description:
      'Needs blog.taxonomy.edit. Body { ids: [id] } (1 to 200). Each tag no version ever named ' +
      'and none is merged into is deleted with its old addresses; the others are skipped with ' +
      'their reason (in-use, not-found). Answers { deleted, skipped }. Audited per tag deleted.',
  })
  @ApiHeader(CSRF)
  @ApiBody(BODY)
  @ApiOkResponse(BODY)
  @ApiBadRequestResponse(BAD)
  @ApiForbiddenResponse(FORBIDDEN)
  async removeMany(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    this.body(request, body, ['ids']);
    return this.answer(
      'blog.delete-tags-route',
      context,
      await this.deleteMany.execute(context, { body }),
    );
  }

  @Put(':tag')
  @ApiOperation({
    summary: 'Rename a tag (admin)',
    description:
      'Needs blog.taxonomy.edit. Body any of { names: { locale: name } (the whole list, the ' +
      'Market default language required), descriptions: { locale: text or null }, slug }. A new ' +
      "slug must be no other tag's address or old address; the old one becomes a redirect. A " +
      'merged tag is not edited. Blocked words are refused. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody(BODY)
  @ApiOkResponse(BODY)
  @ApiBadRequestResponse(BAD)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ ...ERROR, description: 'blog.tag-slug-taken or blog.tag-not-active' })
  async put(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('tag') tag: string,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    this.body(request, body, ['names', 'slug', 'descriptions']);
    return this.answer(
      'blog.update-tag-route',
      context,
      await this.update.execute(context, { tag, body }),
    );
  }

  @Post(':tag/unmerge')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Undo the merge of a tag (admin)',
    description:
      'Needs blog.taxonomy.edit. The tag and its address are its own again; open drafts saved ' +
      'meanwhile stay on the target. Answers { tag, draftsSavedSinceMerge }. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse(BODY)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ ...ERROR, description: 'blog.wrong-state' })
  async undoMerge(
    @Call() context: CallContext,
    @Param('tag') tag: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'blog.unmerge-tag-route',
      context,
      await this.unmerge.execute(context, { tag }),
    );
  }

  @Delete(':tag')
  @ApiOperation({
    summary: 'Delete a tag (admin)',
    description:
      'Needs blog.taxonomy.edit. Only a tag no version (retired ones included) ever named and ' +
      'none is merged into; otherwise hide or merge it. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse(BODY)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ ...ERROR, description: 'blog.tag-in-use' })
  async remove(
    @Call() context: CallContext,
    @Param('tag') tag: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'blog.delete-tag-route',
      context,
      await this.deleteOne.execute(context, { tag }),
    );
  }
}
