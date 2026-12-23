import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import { EVENT_STATUSES } from './event-details';
import { OWNER_TYPES, POST_KINDS } from './content';
import { VERSION_STATES, type VersionState } from './lifecycle';

// The audited actions of the blog, registered at boot with
// `registerAuditActions('blog', BLOG_AUDIT_ACTIONS)`. Ids, enums, whole numbers and instants only:
// no title, text, note, slug or URL of a post is ever written to the audit.

export const BLOG_POST_TARGET = 'blog.post';
export const BLOG_CATEGORY_TARGET = 'blog.category';
export const BLOG_TAG_TARGET = 'blog.tag';

const KIND = auditField.enumOf(POST_KINDS);
const OWNER = auditField.enumOf(OWNER_TYPES);
const EDIT_OPERATION = auditField.enumOf(['update', 'new-draft', 'reviewer-edit'] as const);
const EVENT_STATUS = auditField.enumOf(EVENT_STATUSES);
const PAUSE_CAUSE = auditField.enumOf(['editor', 'seller-switch-off'] as const);

/** A post was created (a draft); `copied` says it was started from a post of another Market. */
export const BlogPostCreated = defineAuditAction({
  action: 'blog.post.create',
  targetType: BLOG_POST_TARGET,
  actors: ['authenticated'],
  after: { kind: KIND, ownerType: OWNER, copied: auditField.boolean() },
});

/**
 * A post was duplicated in the same Market: a new platform draft (the target) made from a version of
 * another post, with everything it carried. `sourceVersionNo` names the version copied.
 */
export const BlogPostDuplicated = defineAuditAction({
  action: 'blog.post.duplicate',
  targetType: BLOG_POST_TARGET,
  actors: ['authenticated'],
  after: { kind: KIND, sourcePostId: auditField.id(), sourceVersionNo: auditField.integer() },
});

/** A draft was saved, a new draft was started from an approved or live version, or a reviewer edited. */
export const BlogPostDraftSaved = defineAuditAction({
  action: 'blog.post.save-draft',
  targetType: BLOG_POST_TARGET,
  actors: ['authenticated'],
  after: { operation: EDIT_OPERATION, versionNo: auditField.integer() },
});

/** A draft was sent for review. `quotaUsed` is true when it used a unit of the seller's month. */
export const BlogPostSubmitted = defineAuditAction({
  action: 'blog.post.submit',
  targetType: BLOG_POST_TARGET,
  actors: ['authenticated'],
  after: { versionNo: auditField.integer(), quotaUsed: auditField.boolean() },
});

/**
 * A reviewer approved a version. `selfApproved`: the approver also wrote or sent it (a Market with
 * one admin, after a fresh step-up, whose verification time is recorded).
 */
export const BlogPostApproved = defineAuditAction({
  action: 'blog.post.approve',
  targetType: BLOG_POST_TARGET,
  actors: ['authenticated'],
  after: {
    versionNo: auditField.integer(),
    selfApproved: auditField.boolean(),
    stepUpVerifiedAt: auditField.optional(auditField.instant()),
  },
});

/** A reviewer sent a version back with a note. */
export const BlogPostChangesRequested = defineAuditAction({
  action: 'blog.post.request-changes',
  targetType: BLOG_POST_TARGET,
  actors: ['authenticated'],
  after: { versionNo: auditField.integer() },
});

/** An approved version went live, by an admin or (system) by the worker at its scheduled time. */
export const BlogPostPublished = defineAuditAction({
  action: 'blog.post.publish',
  targetType: BLOG_POST_TARGET,
  actors: ['authenticated', 'system'],
  after: { versionNo: auditField.integer(), scheduled: auditField.boolean() },
});

/** An approved version was scheduled to go live at an instant, or the schedule was removed. */
export const BlogPostScheduled = defineAuditAction({
  action: 'blog.post.schedule',
  targetType: BLOG_POST_TARGET,
  // The system removes the schedules of a seller whose blog access was turned off.
  actors: ['authenticated', 'system'],
  before: { scheduledAt: auditField.optional(auditField.instant()) },
  after: {
    versionNo: auditField.integer(),
    scheduledAt: auditField.optional(auditField.instant()),
    cause: auditField.optional(auditField.enumOf(['seller-switch-off'] as const)),
  },
});

/** A live post was taken off the site, by an editor or (system) because its seller lost blog access. */
export const BlogPostPaused = defineAuditAction({
  action: 'blog.post.pause',
  targetType: BLOG_POST_TARGET,
  actors: ['authenticated', 'system'],
  after: { cause: PAUSE_CAUSE },
});

/** A paused post is live again. */
export const BlogPostResumed = defineAuditAction({
  action: 'blog.post.resume',
  targetType: BLOG_POST_TARGET,
  actors: ['authenticated'],
  after: { versionNo: auditField.integer() },
});

/** A post was archived; `wasLive` says it had been on the site (its address now answers 410). */
export const BlogPostArchived = defineAuditAction({
  action: 'blog.post.archive',
  targetType: BLOG_POST_TARGET,
  actors: ['authenticated'],
  after: { wasLive: auditField.boolean() },
});

/** The slug of a published post changed; `redirected` says its old address now redirects. */
export const BlogPostSlugChanged = defineAuditAction({
  action: 'blog.post.rename-slug',
  targetType: BLOG_POST_TARGET,
  actors: ['authenticated'],
  after: { redirected: auditField.boolean() },
});

/** A post was made the featured one of the Market, or stopped being it. */
export const BlogPostFeatured = defineAuditAction({
  action: 'blog.post.feature',
  targetType: BLOG_POST_TARGET,
  actors: ['authenticated'],
  before: { featured: auditField.boolean() },
  after: { featured: auditField.boolean() },
});

/** The status of an event changed on the live post at once, with no review. */
export const BlogPostEventStatusChanged = defineAuditAction({
  action: 'blog.post.change-event-status',
  targetType: BLOG_POST_TARGET,
  actors: ['authenticated'],
  before: { eventStatus: EVENT_STATUS },
  after: { eventStatus: EVENT_STATUS, messageSet: auditField.boolean() },
});

/** A category was created or changed; whether its address or its parent changed. */
export const BlogCategorySaved = defineAuditAction({
  action: 'blog.category.save',
  targetType: BLOG_CATEGORY_TARGET,
  actors: ['authenticated'],
  after: {
    created: auditField.boolean(),
    localeCount: auditField.integer(),
    slugChanged: auditField.optional(auditField.boolean()),
    parentChanged: auditField.optional(auditField.boolean()),
  },
});

/** The row switch "Shown on site" of a category. */
export const BlogCategoryShown = defineAuditAction({
  action: 'blog.category.show',
  targetType: BLOG_CATEGORY_TARGET,
  actors: ['authenticated'],
  after: { shown: auditField.boolean() },
});

/** A category moved (reorder, drag, Move under, or handed to a merge target); no parent: top level. */
export const BlogCategoryMoved = defineAuditAction({
  action: 'blog.category.move',
  targetType: BLOG_CATEGORY_TARGET,
  actors: ['authenticated'],
  after: { parentId: auditField.optional(auditField.id()), position: auditField.integer() },
});

/** A category was merged into another (its successor). */
export const BlogCategoryMerged = defineAuditAction({
  action: 'blog.category.merge',
  targetType: BLOG_CATEGORY_TARGET,
  actors: ['authenticated'],
  after: { mergedIntoId: auditField.id() },
});

/** A merge was undone; `mergedIntoId` is the successor it had. */
export const BlogCategoryUnmerged = defineAuditAction({
  action: 'blog.category.unmerge',
  targetType: BLOG_CATEGORY_TARGET,
  actors: ['authenticated'],
  after: { mergedIntoId: auditField.id() },
});

/** A category was archived (true) or restored (false). */
export const BlogCategoryArchived = defineAuditAction({
  action: 'blog.category.archive',
  targetType: BLOG_CATEGORY_TARGET,
  actors: ['authenticated'],
  after: { archived: auditField.boolean() },
});

export const BlogCategoryDeleted = defineAuditAction({
  action: 'blog.category.delete',
  targetType: BLOG_CATEGORY_TARGET,
  actors: ['authenticated'],
  after: { deleted: auditField.boolean() },
});

/**
 * A tag was created or changed. `source`: the Tags page or the post editor (any writer may create a
 * tag inline, john Q2); how many languages it has a name in; whether its address changed.
 */
export const BlogTagSaved = defineAuditAction({
  action: 'blog.tag.save',
  targetType: BLOG_TAG_TARGET,
  actors: ['authenticated'],
  after: {
    created: auditField.boolean(),
    source: auditField.optional(auditField.enumOf(['tags-page', 'editor'] as const)),
    localeCount: auditField.optional(auditField.integer()),
    slugChanged: auditField.optional(auditField.boolean()),
  },
});

/** The "Hidden" switch of a tag. */
export const BlogTagHidden = defineAuditAction({
  action: 'blog.tag.hide',
  targetType: BLOG_TAG_TARGET,
  actors: ['authenticated'],
  after: { hidden: auditField.boolean() },
});

/** A tag was merged into another (its successor). */
export const BlogTagMerged = defineAuditAction({
  action: 'blog.tag.merge',
  targetType: BLOG_TAG_TARGET,
  actors: ['authenticated'],
  after: { mergedIntoId: auditField.id() },
});

/** A merge was undone; `mergedIntoId` is the successor it had. */
export const BlogTagUnmerged = defineAuditAction({
  action: 'blog.tag.unmerge',
  targetType: BLOG_TAG_TARGET,
  actors: ['authenticated'],
  after: { mergedIntoId: auditField.id() },
});

export const BlogTagDeleted = defineAuditAction({
  action: 'blog.tag.delete',
  targetType: BLOG_TAG_TARGET,
  actors: ['authenticated'],
  after: { deleted: auditField.boolean() },
});

export const BLOG_MEDIA_TARGET = 'blog.media';

/** A picture was added to the blog media library; the size of its `large` rendition. */
export const BlogMediaUploaded = defineAuditAction({
  action: 'blog.media.upload',
  targetType: BLOG_MEDIA_TARGET,
  actors: ['authenticated'],
  after: { width: auditField.integer(), height: auditField.integer() },
});

/** A version state as an audit code (`in_review` is written `in-review`). */
const AUDIT_VERSION_STATES = VERSION_STATES.map((state) =>
  state.replace('_', '-'),
) as unknown as readonly ['draft', 'in-review', 'returned', 'approved', 'live', 'retired'];
export const auditVersionState = (state: VersionState) =>
  state.replace('_', '-') as (typeof AUDIT_VERSION_STATES)[number];

/**
 * An admin made a one-time preview link of one version of a post (blog upgrade PR 4.5): which
 * version (its state and number) and how long the link lasts. Never the token.
 */
export const BlogPostPreviewStarted = defineAuditAction({
  action: 'blog.post.preview',
  targetType: BLOG_POST_TARGET,
  actors: ['authenticated'],
  after: {
    versionState: auditField.enumOf(AUDIT_VERSION_STATES),
    versionNo: auditField.integer(),
    lifetimeSeconds: auditField.integer(),
  },
});

export const BLOG_AUDIT_ACTIONS = [
  BlogPostCreated,
  BlogPostDuplicated,
  BlogPostDraftSaved,
  BlogPostSubmitted,
  BlogPostApproved,
  BlogPostChangesRequested,
  BlogPostPublished,
  BlogPostScheduled,
  BlogPostPaused,
  BlogPostResumed,
  BlogPostArchived,
  BlogPostSlugChanged,
  BlogPostFeatured,
  BlogPostEventStatusChanged,
  BlogCategorySaved,
  BlogCategoryShown,
  BlogCategoryMoved,
  BlogCategoryMerged,
  BlogCategoryUnmerged,
  BlogCategoryArchived,
  BlogCategoryDeleted,
  BlogTagSaved,
  BlogTagHidden,
  BlogTagMerged,
  BlogTagUnmerged,
  BlogTagDeleted,
  BlogMediaUploaded,
  BlogPostPreviewStarted,
] as const;
