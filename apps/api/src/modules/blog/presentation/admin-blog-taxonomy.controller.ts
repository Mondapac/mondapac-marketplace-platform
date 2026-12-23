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
import { CreateBlogCategory } from '../application/use-cases/create-category.use-case';
import { CreateBlogTag } from '../application/use-cases/create-tag.use-case';
import { DeleteBlogCategory } from '../application/use-cases/delete-category.use-case';
import { DeleteBlogTag } from '../application/use-cases/delete-tag.use-case';
import { ListBlogTaxonomy } from '../application/use-cases/list-taxonomy.use-case';
import { UpdateBlogCategory } from '../application/use-cases/update-category.use-case';
import { ShowBlogCategory } from '../application/use-cases/show-category.use-case';
import { ReorderBlogCategories } from '../application/use-cases/reorder-categories.use-case';
import { MergeBlogCategories } from '../application/use-cases/merge-categories.use-case';
import { UnmergeBlogCategory } from '../application/use-cases/unmerge-category.use-case';
import { ArchiveBlogCategory } from '../application/use-cases/archive-category.use-case';
import { RestoreBlogCategory } from '../application/use-cases/restore-category.use-case';
import { closedBody, plain, refusal } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const BODY = { type: Object };
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const FORBIDDEN = { ...ERROR, description: 'access.denied or request.csrf' };
const BAD = { ...ERROR, description: 'validation.failed (details.fields)' };
const CATEGORY_KEYS = ['slug', 'names', 'texts', 'parentId', 'position', 'shown', 'coverImageId'];

/** The categories and tags of the blog, for admins. Every answer is `Cache-Control: no-store`. */
@ApiTags('blog')
@RoutePopulation('admin')
@ReadsSession()
@Controller('blog/admin/taxonomy')
export class AdminBlogTaxonomyController {
  readonly #logger = new Logger('AdminBlogTaxonomyController');

  constructor(
    private readonly list: ListBlogTaxonomy,
    private readonly createCategory: CreateBlogCategory,
    private readonly updateCategory: UpdateBlogCategory,
    private readonly deleteCategory: DeleteBlogCategory,
    private readonly showCategory: ShowBlogCategory,
    private readonly reorderCategories: ReorderBlogCategories,
    private readonly mergeCategories: MergeBlogCategories,
    private readonly unmergeCategory: UnmergeBlogCategory,
    private readonly archiveCategory: ArchiveBlogCategory,
    private readonly restoreCategory: RestoreBlogCategory,
    private readonly createTag: CreateBlogTag,
    private readonly deleteTag: DeleteBlogTag,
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
    summary: 'The categories and tags (admin)',
    description:
      'Needs blog.post.read. Every category (active, merged, archived) with parentId, names, texts, shown, shownOnSite, hiddenByParent, state, counts and deletable; the tags; the Market languages for category names (locales).',
  })
  @ApiOkResponse(BODY)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async index(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'blog.list-taxonomy-route',
      context,
      await this.list.execute(context, undefined),
    );
  }

  @Post('categories')
  @ApiOperation({
    summary: 'Create a category (admin)',
    description:
      'Needs blog.taxonomy.edit. Body { slug, names: { locale: name }, texts?: { locale: { description?, seoTitle?, seoDescription? } }, parentId?, position?, shown?, coverImageId? }. Two levels only. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody(BODY)
  @ApiCreatedResponse(BODY)
  @ApiBadRequestResponse(BAD)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiConflictResponse({ ...ERROR, description: 'blog.category-slug-taken or blog.category-depth' })
  async postCategory(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    this.body(request, body, CATEGORY_KEYS);
    return this.answer(
      'blog.create-category-route',
      context,
      await this.createCategory.execute(context, { body }),
    );
  }

  @Put('categories/:category')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Change a category (admin)',
    description:
      'Needs blog.taxonomy.edit. Body { names, slug?, texts?, parentId?, position?, shown?, coverImageId? }; names is the whole list. A new slug keeps the old one as a redirect. A merged or archived category is refused. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody(BODY)
  @ApiOkResponse(BODY)
  @ApiBadRequestResponse(BAD)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'blog.category-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'blog.category-slug-taken, blog.category-depth or blog.category-not-active',
  })
  async putCategory(
    @Call() context: CallContext,
    @Param('category') category: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    this.body(request, body, CATEGORY_KEYS);
    return this.answer(
      'blog.update-category-route',
      context,
      await this.updateCategory.execute(context, { category, body }),
    );
  }

  @Delete('categories/:category')
  @ApiOperation({
    summary: 'Delete a category (admin)',
    description:
      'Needs blog.taxonomy.edit. Refused while any version (retired ones included) uses it, a category is merged into it, or it has subcategories (deletable in the list). Audited.',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse(BODY)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'blog.category-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'blog.category-in-use or blog.category-has-subcategories',
  })
  async removeCategory(
    @Call() context: CallContext,
    @Param('category') category: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'blog.delete-category-route',
      context,
      await this.deleteCategory.execute(context, { category }),
    );
  }

  @Put('categories/:category/shown')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Switch "Shown on site" of a category at once (admin)',
    description:
      'Needs blog.taxonomy.edit. Body { shown }. Undo is the same call with the old value. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody(BODY)
  @ApiOkResponse(BODY)
  @ApiBadRequestResponse(BAD)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'blog.category-not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'blog.category-not-active' })
  async putShown(
    @Call() context: CallContext,
    @Param('category') category: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    this.body(request, body, ['shown']);
    return this.answer(
      'blog.show-category-route',
      context,
      await this.showCategory.execute(context, { category, body }),
    );
  }

  @Post('categories/reorder')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Order one level of the category tree (admin)',
    description:
      'Needs blog.taxonomy.edit. Body { parentId: id | null, ids: [id] }: the whole new order of the active categories under parentId (null: top level); an id from another level moves there. Answers { categories }. Audited per moved category.',
  })
  @ApiHeader(CSRF)
  @ApiBody(BODY)
  @ApiOkResponse(BODY)
  @ApiBadRequestResponse(BAD)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiConflictResponse({
    ...ERROR,
    description:
      'conflict.stale (an active category of that level is missing), blog.category-depth or blog.category-not-active',
  })
  async reorder(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    this.body(request, body, ['parentId', 'ids']);
    return this.answer(
      'blog.reorder-categories-route',
      context,
      await this.reorderCategories.execute(context, { body }),
    );
  }

  @Post('categories/merge')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Merge categories into one (admin)',
    description:
      'Needs blog.taxonomy.edit. Body { targetId, sourceIds: [id] } (1 to 50). The sources show their posts under the target and their addresses lead to it; their subcategories move under the target. Versions are not changed. Answers the target. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody(BODY)
  @ApiOkResponse(BODY)
  @ApiBadRequestResponse(BAD)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiConflictResponse({ ...ERROR, description: 'blog.category-not-active or blog.category-depth' })
  async merge(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    this.body(request, body, ['targetId', 'sourceIds']);
    return this.answer(
      'blog.merge-categories-route',
      context,
      await this.mergeCategories.execute(context, { body }),
    );
  }

  @Post('categories/:category/unmerge')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Undo the merge of a category (admin)',
    description:
      'Needs blog.taxonomy.edit. Answers { category, draftsSavedSinceMerge, movedToTopLevel }. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse(BODY)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'blog.category-not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'blog.wrong-state (not merged)' })
  async unmerge(
    @Call() context: CallContext,
    @Param('category') category: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'blog.unmerge-category-route',
      context,
      await this.unmergeCategory.execute(context, { category }),
    );
  }

  @Post('categories/:category/archive')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Archive a category (admin)',
    description:
      'Needs blog.taxonomy.edit. It leaves the site and the editor picker; its posts show without a category. Its active subcategories must be moved, merged or archived first. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse(BODY)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'blog.category-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'blog.category-has-subcategories or blog.category-not-active',
  })
  async archive(
    @Call() context: CallContext,
    @Param('category') category: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'blog.archive-category-route',
      context,
      await this.archiveCategory.execute(context, { category }),
    );
  }

  @Post('categories/:category/restore')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Restore an archived category (admin)',
    description:
      'Needs blog.taxonomy.edit. Under its parent when that one is still an active top-level category, else at the top level. Answers { category, movedToTopLevel }. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse(BODY)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'blog.category-not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'blog.wrong-state (not archived)' })
  async restore(
    @Call() context: CallContext,
    @Param('category') category: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'blog.restore-category-route',
      context,
      await this.restoreCategory.execute(context, { category }),
    );
  }

  @Post('tags')
  @ApiOperation({
    summary: 'Create a tag (admin)',
    description:
      'Needs blog.taxonomy.edit. Body { name, slug? }; the address is made from the name when not given. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody(BODY)
  @ApiCreatedResponse(BODY)
  @ApiBadRequestResponse(BAD)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiConflictResponse({ ...ERROR, description: 'blog.tag-slug-taken' })
  async postTag(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    this.body(request, body, ['name', 'slug']);
    return this.answer(
      'blog.create-tag-route',
      context,
      await this.createTag.execute(context, { body }),
    );
  }

  @Delete('tags/:tag')
  @ApiOperation({
    summary: 'Delete a tag (admin)',
    description: 'Needs blog.taxonomy.edit. Refused while a version uses it. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse(BODY)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'blog.tag-not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'blog.tag-in-use' })
  async removeTag(
    @Call() context: CallContext,
    @Param('tag') tag: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'blog.delete-tag-route',
      context,
      await this.deleteTag.execute(context, { tag }),
    );
  }
}
