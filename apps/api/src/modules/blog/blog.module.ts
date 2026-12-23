import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import { CatalogModule } from '../catalog';
import { CertificationModule } from '../certification';
import { SellersModule } from '../sellers';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER } from '../../platform/audit/audit-writer';
import {
  registerPermissions,
  registerStepUpActions,
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type UseCaseGate,
} from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerEvents } from '../../platform/events/event-catalogue';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { OBJECT_STORE } from '../../platform/storage/object-store';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import type { BlogDependencies } from './application/blog-dependencies';
import { BLOG_IMAGE_PROCESSOR } from './application/ports/blog-image-processor';
import { BLOG_LINKS } from './application/ports/blog-links';
import { BLOG_MEDIA_STORE } from './application/ports/blog-media.store';
import { BLOG_POLICY } from './application/ports/blog-policy';
import { BLOG_REPOSITORY } from './application/ports/blog.repository';
import { ApproveBlogPost } from './application/use-cases/approve-post.use-case';
import { ArchiveBlogPost } from './application/use-cases/archive-post.use-case';
import { ChangeBlogEventStatus } from './application/use-cases/change-event-status.use-case';
import { CreateBlogCategory } from './application/use-cases/create-category.use-case';
import { CreateBlogPost } from './application/use-cases/create-post.use-case';
import { CreateBlogTag } from './application/use-cases/create-tag.use-case';
import { CreateBlogTagInline } from './application/use-cases/create-tag-inline.use-case';
import { DeleteBlogTags } from './application/use-cases/delete-tags.use-case';
import { ExportBlogTags } from './application/use-cases/export-tags.use-case';
import { FindSimilarBlogTags } from './application/use-cases/similar-tags.use-case';
import { HideBlogTags } from './application/use-cases/hide-tags.use-case';
import { ListBlogTags } from './application/use-cases/list-tags.use-case';
import { MergeBlogTags } from './application/use-cases/merge-tags.use-case';
import { PickBlogTags } from './application/use-cases/pick-tags.use-case';
import { PreviewBlogTagMerge } from './application/use-cases/preview-tag-merge.use-case';
import { UnmergeBlogTag } from './application/use-cases/unmerge-tag.use-case';
import { UpdateBlogTag } from './application/use-cases/update-tag.use-case';
import { ViewBlogTag } from './application/use-cases/view-tag.use-case';
import { DeleteBlogCategory } from './application/use-cases/delete-category.use-case';
import { DeleteBlogTag } from './application/use-cases/delete-tag.use-case';
import { FeatureBlogPost } from './application/use-cases/feature-post.use-case';
import { ListBlogMedia } from './application/use-cases/list-media.use-case';
import { ListBlogPosts } from './application/use-cases/list-posts.use-case';
import { ExportBlogPosts } from './application/use-cases/export-posts.use-case';
import { BlogPostEditProbe } from './application/use-cases/post-edit-probe.use-case';
import { BlogPostPauseProbe } from './application/use-cases/post-pause-probe.use-case';
import { BlogPostPublishProbe } from './application/use-cases/post-publish-probe.use-case';
import { BlogPostReviewProbe } from './application/use-cases/post-review-probe.use-case';
import { POST_ROW_KEYS, type AdminPostListDependencies } from './application/admin-post-list-flow';
import { ADMIN_POST_LIST_READER } from './application/ports/admin-post-list.reader';
import { SHEET_WRITER } from '../../platform/list-export';
import { ListBlogTaxonomy } from './application/use-cases/list-taxonomy.use-case';
import { PauseBlogPost } from './application/use-cases/pause-post.use-case';
import { PauseSellerBlogPosts } from './application/use-cases/pause-seller-posts.use-case';
import { DuplicateBlogPost } from './application/use-cases/duplicate-post.use-case';
import { PrepareBlogPostCopy } from './application/use-cases/prepare-post-copy.use-case';
import { PublishDueBlogPosts } from './application/use-cases/publish-due.use-case';
import { PublishBlogPost } from './application/use-cases/publish-post.use-case';
import { RenameBlogPostSlug } from './application/use-cases/rename-post-slug.use-case';
import { RequestBlogPostChanges } from './application/use-cases/request-changes.use-case';
import { ResumeBlogPost } from './application/use-cases/resume-post.use-case';
import { EditBlogPostInReview } from './application/use-cases/reviewer-edit.use-case';
import { RunBlogPostChecks } from './application/use-cases/run-checks.use-case';
import { RunBlogDraftChecks } from './application/use-cases/draft-checks.use-case';
import { ScheduleBlogPost } from './application/use-cases/schedule-post.use-case';
import { ArchiveOwnBlogPost } from './application/use-cases/seller-archive-post.use-case';
import { ChangeOwnBlogEventStatus } from './application/use-cases/seller-change-event-status.use-case';
import { CreateOwnBlogPost } from './application/use-cases/seller-create-post.use-case';
import { ListOwnBlogPosts } from './application/use-cases/seller-list-posts.use-case';
import { ListBlogTaxonomyForSeller } from './application/use-cases/seller-list-taxonomy.use-case';
import { SubmitOwnBlogPost } from './application/use-cases/seller-submit-post.use-case';
import { UpdateOwnBlogPostDraft } from './application/use-cases/seller-update-draft.use-case';
import { ViewOwnBlogPost } from './application/use-cases/seller-view-post.use-case';
import { SubmitBlogPost } from './application/use-cases/submit-post.use-case';
import { UnscheduleBlogPost } from './application/use-cases/unschedule-post.use-case';
import { UpdateBlogCategory } from './application/use-cases/update-category.use-case';
import { ShowBlogCategory } from './application/use-cases/show-category.use-case';
import { ReorderBlogCategories } from './application/use-cases/reorder-categories.use-case';
import { MergeBlogCategories } from './application/use-cases/merge-categories.use-case';
import { UnmergeBlogCategory } from './application/use-cases/unmerge-category.use-case';
import { ArchiveBlogCategory } from './application/use-cases/archive-category.use-case';
import { RestoreBlogCategory } from './application/use-cases/restore-category.use-case';
import { UpdateBlogPostDraft } from './application/use-cases/update-draft.use-case';
import { UploadBlogMedia } from './application/use-cases/upload-media.use-case';
import { ViewBlogMediaFile } from './application/use-cases/view-media-file.use-case';
import { ViewBlogPost } from './application/use-cases/view-post.use-case';
import { ViewPublicBlogImage } from './application/use-cases/view-public-image.use-case';
import { ViewPublicBlogTaxonomy } from './application/use-cases/view-public-taxonomy.use-case';
import { ViewPublicBlogCategory } from './application/use-cases/view-public-category.use-case';
import { ViewPublicBlogTag } from './application/use-cases/view-public-tag.use-case';
import { ViewPublishedBlogPost } from './application/use-cases/view-published-post.use-case';
import { ListLinkedBlogPosts } from './application/use-cases/view-linked-posts.use-case';
import { ListPublishedBlogPosts } from './application/use-cases/view-published-posts.use-case';
import { ViewUpcomingBlogEvents } from './application/use-cases/view-upcoming-events.use-case';
import { BLOG_PERMISSIONS } from './contracts/permissions';
import { BLOG_STEP_UP_ACTIONS } from './contracts/step-up';
import { BLOG_AUDIT_ACTIONS } from './domain/audit';
import { BLOG_EVENTS } from './domain/events';
import { blogProviders } from './infrastructure/blog-providers';
import { postPreviewProviders } from './infrastructure/post-preview-providers';
import { AdminBlogPreviewController } from './presentation/admin-blog-preview.controller';
import {
  PublicBlogPreviewController,
  PublicBlogPreviewImageController,
} from './presentation/public-blog-preview.controller';
import { AdminBlogController } from './presentation/admin-blog.controller';
import { AdminBlogMediaController } from './presentation/admin-blog-media.controller';
import { AdminBlogTaxonomyController } from './presentation/admin-blog-taxonomy.controller';
import { AdminBlogTagsController } from './presentation/admin-blog-tags.controller';
import { publishDueJob } from './presentation/jobs/publish-due.job';
import { PublicBlogController } from './presentation/public-blog.controller';
import { PublicBlogImageController } from './presentation/public-blog-image.controller';
import { SellerBlogController } from './presentation/seller-blog.controller';
import { sellerBlogAccessSubscriptions } from './presentation/subscribers/seller-blog-access.subscriptions';
import { ListsModule, registerLists } from '../lists';
import { BLOG_LISTS } from './application/saved-filters/list-definitions';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: BlogDependencies) => U;

const PORTS: readonly [keyof BlogDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['posts', BLOG_REPOSITORY],
  ['policy', BLOG_POLICY],
  ['links', BLOG_LINKS],
  ['audit', AUDIT_WRITER],
  ['outbox', OUTBOX_WRITER],
  ['stepUp', STEP_UP_CONSUMER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
  ['media', BLOG_MEDIA_STORE],
  ['imageProcessor', BLOG_IMAGE_PROCESSOR],
  ['objectStore', OBJECT_STORE],
  ['sheetWriter', SHEET_WRITER],
];

/** Every blog use case shares one dependency object, built from the same ports. */
function useCaseProvider<U>(type: UseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as BlogDependencies,
      ),
  };
}

type PostListUseCaseClass<U> = new (gate: UseCaseGate, deps: AdminPostListDependencies) => U;
const PROBES = [BlogPostEditProbe, BlogPostReviewProbe, BlogPostPublishProbe, BlogPostPauseProbe];

/** The admin Blog posts list and its export: the reader, one probe per row key, the writer. */
function postListUseCaseProvider<U>(type: PostListUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, UNIT_OF_WORK, ADMIN_POST_LIST_READER, ...PROBES, SHEET_WRITER, CLOCK],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: AdminPostListDependencies['unitOfWork'],
      list: AdminPostListDependencies['list'],
      edit: BlogPostEditProbe,
      review: BlogPostReviewProbe,
      publish: BlogPostPublishProbe,
      pause: BlogPostPauseProbe,
      sheetWriter: AdminPostListDependencies['sheetWriter'],
      clock: AdminPostListDependencies['clock'],
    ) => {
      const [editKey, reviewKey, publishKey, pauseKey] = POST_ROW_KEYS;
      return new type(gate, {
        unitOfWork,
        list,
        probes: { [editKey]: edit, [reviewKey]: review, [publishKey]: publish, [pauseKey]: pause },
        sheetWriter,
        clock,
      });
    },
  };
}

/**
 * Blog: posts of four kinds (product, brand, event, news) for the buyer site, written by the
 * platform's editors and, where an admin has switched a seller's blog access on, by sellers (four
 * posts a month by default). A post is a closed list of text blocks and typed cards, never HTML.
 * Every change is a version; a version is checked automatically, reviewed by a person other than
 * its author and made live by a person who holds the protected publish key (now, or at a scheduled
 * time by the worker). A published post can be paused at once; an old address redirects, and an
 * address taken off the site answers 410. Buyers read the live version with no session. A post's
 * cover and image blocks name pictures of the blog's own media library, uploaded by admins; buyers
 * read a picture only while a live post shows it.
 */
@Module({
  imports: [CatalogModule, CertificationModule, ListsModule, SellersModule],
  controllers: [
    AdminBlogController,
    AdminBlogTaxonomyController,
    AdminBlogTagsController,
    AdminBlogMediaController,
    SellerBlogController,
    PublicBlogController,
    PublicBlogImageController,
    AdminBlogPreviewController,
    PublicBlogPreviewController,
    PublicBlogPreviewImageController,
  ],
  providers: [
    PersistenceModule.auditWriterFor('blog'),
    PersistenceModule.outboxWriterFor('blog'),
    registerAuditActions('blog', BLOG_AUDIT_ACTIONS),
    registerEvents('blog', BLOG_EVENTS),
    registerPermissions('blog', BLOG_PERMISSIONS),
    registerLists('blog', BLOG_LISTS),
    registerStepUpActions('blog', BLOG_STEP_UP_ACTIONS),
    ...blogProviders,
    ...postPreviewProviders(PORTS),
    ...[
      ApproveBlogPost,
      ArchiveBlogPost,
      ChangeBlogEventStatus,
      CreateBlogCategory,
      CreateBlogPost,
      CreateBlogTag,
      CreateBlogTagInline,
      DeleteBlogCategory,
      DeleteBlogTag,
      DeleteBlogTags,
      ExportBlogTags,
      FindSimilarBlogTags,
      HideBlogTags,
      ListBlogTags,
      MergeBlogTags,
      PickBlogTags,
      PreviewBlogTagMerge,
      UnmergeBlogTag,
      UpdateBlogTag,
      ViewBlogTag,
      DuplicateBlogPost,
      FeatureBlogPost,
      ListBlogTaxonomy,
      PauseBlogPost,
      PrepareBlogPostCopy,
      PublishBlogPost,
      RenameBlogPostSlug,
      RequestBlogPostChanges,
      ResumeBlogPost,
      EditBlogPostInReview,
      RunBlogPostChecks,
      RunBlogDraftChecks,
      ScheduleBlogPost,
      ArchiveOwnBlogPost,
      ChangeOwnBlogEventStatus,
      CreateOwnBlogPost,
      ListOwnBlogPosts,
      ListBlogTaxonomyForSeller,
      SubmitOwnBlogPost,
      UpdateOwnBlogPostDraft,
      ViewOwnBlogPost,
      SubmitBlogPost,
      UnscheduleBlogPost,
      UpdateBlogCategory,
      ShowBlogCategory,
      ReorderBlogCategories,
      MergeBlogCategories,
      UnmergeBlogCategory,
      ArchiveBlogCategory,
      RestoreBlogCategory,
      UpdateBlogPostDraft,
      ViewBlogPost,
      ViewPublicBlogTaxonomy,
      ViewPublicBlogCategory,
      ViewPublicBlogTag,
      ViewPublishedBlogPost,
      ListPublishedBlogPosts,
      ListLinkedBlogPosts,
      ViewUpcomingBlogEvents,
      PublishDueBlogPosts,
      PauseSellerBlogPosts,
      UploadBlogMedia,
      ListBlogMedia,
      ViewBlogMediaFile,
      ViewPublicBlogImage,
    ].map((type) => useCaseProvider(type as UseCaseClass<unknown>)),
    ...[ListBlogPosts, ExportBlogPosts].map((type) =>
      postListUseCaseProvider(type as PostListUseCaseClass<unknown>),
    ),
    ...PROBES.map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new type(gate),
    })),
    registerJobsFrom('blog', [PublishDueBlogPosts], (publishDue: PublishDueBlogPosts) => [
      publishDueJob(publishDue),
    ]),
    registerSubscriptionsFrom('blog', [PauseSellerBlogPosts], (pause: PauseSellerBlogPosts) =>
      sellerBlogAccessSubscriptions(pause),
    ),
  ],
})
export class BlogModule {}
