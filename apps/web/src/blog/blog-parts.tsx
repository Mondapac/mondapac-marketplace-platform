import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { formatInstantDay } from '../format/instant.ts';
import { Icon } from '../icons/icon.tsx';
import { eventEnded, eventWhen } from './blog-event.ts';
import {
  blogCategoryHref,
  blogEventsHref,
  blogListHref,
  blogPostHref,
  type BlogCard,
  type BlogCategoryChip,
  type BlogEvent,
  type BlogImageUrl,
} from './blog-model.ts';

// The parts every blog page shares (spec sample 8 and 9b): the post card of the magazine grid,
// the category chips (one row that slides sideways on a phone), the event status label and the
// pager. Texts written by the team sit in a `<bdi>`, so a Persian or Arabic title keeps its own
// direction inside while the block itself follows the page's alignment.

/** How wide a cover is drawn: one column on a phone, two or three columns above. */
const CARD_SIZES = '(min-width: 900px) 400px, (min-width: 700px) 50vw, 100vw';
const WIDE_SIZES = '(min-width: 900px) 880px, 100vw';

/**
 * A blog picture: the thumb (400 px) and the large rendition (1600 px) as one `srcset`, cropped by
 * the frame (CSS `aspect-ratio`), so the page does not jump while it loads. Nothing when pictures
 * are off or the id is not one.
 */
export function BlogPicture({
  imageId,
  alt,
  images,
  wide = false,
  eager = false,
}: {
  readonly imageId: string;
  readonly alt: string;
  readonly images: BlogImageUrl | null;
  readonly wide?: boolean;
  readonly eager?: boolean;
}) {
  const large = images?.(imageId, 'large');
  const thumb = images?.(imageId, 'thumb');
  if (large === undefined || thumb === undefined) return null;
  return (
    <img
      className="bl-img"
      src={large}
      srcSet={`${thumb} 400w, ${large} 1600w`}
      sizes={wide ? WIDE_SIZES : CARD_SIZES}
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
    />
  );
}

/** "Postponed", "Cancelled" or "New date"; nothing for an event on as planned. */
export function EventStatus({
  event,
  ended = false,
}: {
  readonly event: BlogEvent;
  /** The event is over (a list card says so; the post page has its own line). */
  readonly ended?: boolean;
}) {
  const t = useTranslations('blog');
  if (ended && event.status !== 'cancelled')
    return <span className="bl-status ended">{t('status-ended')}</span>;
  if (event.status === 'scheduled') return null;
  return (
    <span className={`bl-status ${event.status}`}>
      {t(
        event.status === 'postponed'
          ? 'status-postponed'
          : event.status === 'cancelled'
            ? 'status-cancelled'
            : 'status-rescheduled',
      )}
    </span>
  );
}

/** The line under a card's title: the byline (or "From the seller") and the day it went live. */
export function PostMeta({
  post,
  minutes,
}: {
  readonly post: BlogCard;
  readonly minutes?: number;
}) {
  const t = useTranslations('blog');
  const locale = useLocale();
  const parts: string[] = [];
  if (post.fromSeller) parts.push(t('from-seller'));
  else if (post.author !== undefined) parts.push(post.author);
  if (post.publishedAt !== undefined) parts.push(formatInstantDay(post.publishedAt, locale));
  if (minutes !== undefined) parts.push(t('min-read', { minutes }));
  if (parts.length === 0) return null;
  return (
    <p className="bl-meta">
      {parts.map((part, i) => (
        <span key={i}>
          <bdi>{part}</bdi>
        </span>
      ))}
    </p>
  );
}

/**
 * One post in a list. The title is the link; it covers the whole card (a stretched link), so the
 * card has one stop for the keyboard and one name for a screen reader. A post without a cover
 * shows its title and excerpt only.
 */
export function PostCard({
  post,
  images,
  featured = false,
  headingLevel = 2,
  compact = false,
  nowMs,
}: {
  readonly post: BlogCard;
  readonly images: BlogImageUrl | null;
  /** The server's clock when the page was drawn: a past event is marked Ended. */
  readonly nowMs?: number | undefined;
  /** The large card at the top of the first page. */
  readonly featured?: boolean;
  readonly headingLevel?: 2 | 3;
  /** A short card (the upcoming events beside the list): no cover and no excerpt. */
  readonly compact?: boolean;
}) {
  const t = useTranslations('blog');
  const locale = useLocale();
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  // The cover is decoration here: the title link names the card.
  const cover =
    compact ||
    post.cover === undefined ||
    images?.(post.cover.imageId, 'thumb') === undefined ? null : (
      <BlogPicture imageId={post.cover.imageId} alt="" images={images} eager={featured} />
    );
  return (
    <article
      className={`bl-card${featured ? ' featured' : ''}${compact ? ' compact' : ''}${cover === null ? ' plain' : ''}`}
    >
      {cover === null ? null : <div className="bl-cover">{cover}</div>}
      <div className="bl-cbody">
        {post.category !== undefined || featured ? (
          <p className="bl-kicker">
            {featured ? <span className="bl-flag">{t('featured')}</span> : null}
            {post.category === undefined ? null : (
              <span>
                <bdi>{post.category.name}</bdi>
              </span>
            )}
          </p>
        ) : null}
        <Heading className="bl-ctitle">
          <Link href={blogPostHref(post.slug)}>
            <bdi>{post.title}</bdi>
          </Link>
        </Heading>
        {post.event === undefined ? null : (
          <p className="bl-when">
            <Icon name="clock" />
            <span>{eventWhen(post.event, locale)}</span>
            <EventStatus
              event={post.event}
              ended={nowMs !== undefined && eventEnded(post.event, nowMs)}
            />
          </p>
        )}
        {compact || post.excerpt === '' ? null : (
          <p className="bl-excerpt">
            <bdi>{post.excerpt}</bdi>
          </p>
        )}
        <PostMeta post={post} />
      </div>
    </article>
  );
}

/** The grid of a list page: the featured post first and wide on page 1, then the rest. */
export function PostGrid({
  posts,
  images,
  firstPage,
  nowMs,
}: {
  readonly posts: readonly BlogCard[];
  readonly images: BlogImageUrl | null;
  readonly firstPage: boolean;
  readonly nowMs?: number | undefined;
}) {
  const [first, ...rest] = posts;
  const lead = firstPage && first?.featured === true ? first : undefined;
  return (
    <>
      {lead === undefined ? null : <PostCard post={lead} images={images} featured nowMs={nowMs} />}
      <ul className="bl-grid">
        {(lead === undefined ? posts : rest).map((post) => (
          <li key={post.id}>
            <PostCard post={post} images={images} nowMs={nowMs} />
          </li>
        ))}
      </ul>
    </>
  );
}

/** Which chip is the page's: all posts, one category, or events. */
export type ChipCurrent =
  | { readonly kind: 'all' }
  | { readonly kind: 'events' }
  /** `within`: the page is a subcategory of this category, so its chip is current but not the page. */
  | { readonly kind: 'category'; readonly id: string; readonly within?: boolean }
  | { readonly kind: 'none' };

/**
 * The category chips: All, every top-level category on the site that holds a live post, and
 * Events. The page's own chip is marked current. One row; on a phone it slides sideways.
 */
export function CategoryChips({
  chips,
  current,
}: {
  readonly chips: readonly BlogCategoryChip[];
  readonly current: ChipCurrent;
}) {
  const t = useTranslations('blog');
  const mark = (on: boolean) => (on ? ({ 'aria-current': 'page' } as const) : {});
  // A subcategory page marks its parent's chip as the current one of the row, not as the page.
  const markCategory = (id: string) =>
    current.kind !== 'category' || current.id !== id
      ? {}
      : current.within === true
        ? ({ 'aria-current': 'true' } as const)
        : ({ 'aria-current': 'page' } as const);
  return (
    <nav className="bl-chips" aria-label={t('categories')}>
      <ul>
        <li>
          <Link href={blogListHref()} {...mark(current.kind === 'all')}>
            {t('all')}
          </Link>
        </li>
        {chips.map((chip) => (
          <li key={chip.id}>
            <Link href={blogCategoryHref(chip.slug)} {...markCategory(chip.id)}>
              {chip.name}
            </Link>
          </li>
        ))}
        <li>
          <Link href={blogEventsHref()} {...mark(current.kind === 'events')}>
            {t('events')}
          </Link>
        </li>
      </ul>
    </nav>
  );
}

/**
 * Previous and next page. The API gives `hasMore` and no total, so the pager shows the page the
 * reader is on and the step either way. Nothing when the list has one page.
 */
export function BlogPager({
  page,
  hasMore,
  href,
}: {
  readonly page: number;
  readonly hasMore: boolean;
  readonly href: (page: number) => string;
}) {
  const t = useTranslations('blog');
  if (page <= 1 && !hasMore) return null;
  return (
    <nav className="pager nums shop-pager bl-pager" aria-label={t('page-nav')}>
      {page > 1 ? (
        <Link href={href(page - 1)} rel="prev" aria-label={t('previous-page')}>
          <Icon name="chevl" />
        </Link>
      ) : (
        <span aria-disabled="true" aria-label={t('previous-page')}>
          <Icon name="chevl" />
        </span>
      )}
      <Link
        href={href(page)}
        className="num"
        aria-current="page"
        aria-label={t('page-number', { page })}
      >
        {page}
      </Link>
      {hasMore ? (
        <Link href={href(page + 1)} rel="next" aria-label={t('next-page')}>
          <Icon name="chevr" />
        </Link>
      ) : (
        <span aria-disabled="true" aria-label={t('next-page')}>
          <Icon name="chevr" />
        </span>
      )}
    </nav>
  );
}
