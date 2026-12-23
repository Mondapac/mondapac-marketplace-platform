import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { Crumbs, type Crumb } from '../catalog/results.tsx';
import { ProductCard } from '../home/product-card.tsx';
import { Icon } from '../icons/icon.tsx';
import type { ShelfCard } from '../storefront/types.ts';
import { eventEnded, eventWhen } from './blog-event.ts';
import { BlogPicture, EventStatus, PostCard, PostMeta } from './blog-parts.tsx';
import {
  blogCalendarHref,
  blogCategoryHref,
  blogEventsHref,
  blogListHref,
  blogTagHref,
  readingMinutes,
  type BlogBlock,
  type BlogCard,
  type BlogEvent,
  type BlogImageUrl,
  type BlogPost,
  type BlogTerm,
} from './blog-model.ts';

// One post on the buyer site (spec sample 9 and 9b): the breadcrumb, the title with its byline and
// reading time, the event box for an event post, the cover, the blocks, the tags and "More in
// <category>". The body is a closed list of blocks the API checked: every text is drawn as text,
// never as markup. Product cards are live (price, seals and Add now); a product that cannot be
// sold now has no card.

function Block({
  block,
  images,
  products,
}: {
  readonly block: BlogBlock;
  readonly images: BlogImageUrl | null;
  readonly products: ReadonlyMap<string, ShelfCard>;
}) {
  const t = useTranslations('blog');
  switch (block.type) {
    case 'paragraph':
      return (
        <p>
          <bdi>{block.text}</bdi>
        </p>
      );
    case 'heading':
      return block.level === 2 ? (
        <h2>
          <bdi>{block.text}</bdi>
        </h2>
      ) : (
        <h3>
          <bdi>{block.text}</bdi>
        </h3>
      );
    case 'list': {
      const items = block.items.map((item, i) => (
        <li key={i}>
          <bdi>{item}</bdi>
        </li>
      ));
      return block.ordered ? <ol>{items}</ol> : <ul>{items}</ul>;
    }
    case 'image': {
      if (images?.(block.imageId, 'large') === undefined) return null;
      return (
        <figure className="bl-figure">
          <BlogPicture imageId={block.imageId} alt={block.alt} images={images} wide />
          {block.caption === undefined ? null : (
            <figcaption>
              <bdi>{block.caption}</bdi>
            </figcaption>
          )}
        </figure>
      );
    }
    case 'quote':
      return (
        <figure className="bl-quote">
          <blockquote>
            <bdi>{block.text}</bdi>
          </blockquote>
          {block.attribution === undefined ? null : (
            <figcaption>
              <bdi>{block.attribution}</bdi>
            </figcaption>
          )}
        </figure>
      );
    case 'tip':
      return (
        <aside className="bl-tip">
          <p className="bl-tip-title">
            <Icon name="note" />
            <bdi>{block.title ?? t('tip')}</bdi>
          </p>
          <p>
            <bdi>{block.text}</bdi>
          </p>
        </aside>
      );
    case 'product_cards': {
      const cards = block.productIds
        .map((id) => products.get(id))
        .filter((card): card is ShelfCard => card !== undefined);
      if (cards.length === 0) return null;
      return (
        <section className="bl-products" aria-label={t('products')}>
          <div className="shop-grid">
            {cards.map((card) => (
              <ProductCard key={card.id} product={card} />
            ))}
          </div>
        </section>
      );
    }
  }
}

/** When and where, the status the team set, Register and Add to calendar. */
function EventBox({
  post,
  event,
  nowMs,
  calendar,
}: {
  readonly post: BlogPost;
  readonly event: BlogEvent;
  readonly nowMs: number;
  /** Off in a preview: the calendar file exists only for a live post. */
  readonly calendar: boolean;
}) {
  const t = useTranslations('blog');
  const locale = useLocale();
  const ended = eventEnded(event, nowMs);
  const open = !ended && event.status !== 'cancelled';
  const where =
    event.attendance === 'online'
      ? t('event-online')
      : [event.venueName, event.address].filter((part) => part !== undefined).join(', ');
  return (
    <section className={`bl-event ${event.status}`} aria-label={t('event-details')}>
      <dl>
        <div>
          <dt>{t('event-when')}</dt>
          <dd>
            <span className={event.status === 'cancelled' ? 'bl-struck' : undefined}>
              {eventWhen(event, locale)}
            </span>
            <EventStatus event={event} />
          </dd>
        </div>
        {where === '' ? null : (
          <div>
            <dt>{t('event-where')}</dt>
            <dd>
              <bdi>{where}</bdi>
              {event.attendance === 'mixed' ? ` · ${t('event-mixed')}` : null}
            </dd>
          </div>
        )}
      </dl>
      {event.statusMessage === undefined ? null : (
        <p className="bl-event-note" role="note">
          <bdi>{event.statusMessage}</bdi>
        </p>
      )}
      {ended ? <p className="bl-event-note">{t('event-ended')}</p> : null}
      {open ? (
        <div className="bl-event-act">
          {event.registrationUrl === undefined ? null : (
            <a
              className="btn"
              href={event.registrationUrl}
              rel="noopener noreferrer nofollow"
              target="_blank"
              aria-label={t('register-label', { title: post.title })}
            >
              {t('register')}
              <Icon name="external" />
            </a>
          )}
          {event.status === 'postponed' || !calendar ? null : (
            <a className="btn ghost" href={blogCalendarHref(post.slug)} download>
              <Icon name="download" />
              {t('add-to-calendar')}
            </a>
          )}
        </div>
      ) : null}
    </section>
  );
}

/**
 * The crumbs above a post, before its title: Blog, the parent of its category when that is a
 * subcategory, then its category (or Events for an event post with none). The page and its
 * BreadcrumbList (JSON-LD) both use it.
 */
export function postTrail(
  post: Pick<BlogPost, 'kind' | 'category'>,
  categoryParent: BlogTerm | undefined,
  labels: { readonly blog: string; readonly events: string },
): { href: string; label: string }[] {
  return [
    { href: blogListHref(), label: labels.blog },
    ...(categoryParent === undefined
      ? []
      : [{ href: blogCategoryHref(categoryParent.slug), label: categoryParent.name }]),
    ...(post.category !== undefined
      ? [{ href: blogCategoryHref(post.category.slug), label: post.category.name }]
      : post.kind === 'event'
        ? [{ href: blogEventsHref(), label: labels.events }]
        : []),
  ];
}

export function BlogPostPage({
  post,
  images,
  products,
  more,
  nowMs,
  categoryParent,
  preview = false,
}: {
  readonly post: BlogPost;
  /** Drawn by the blog post preview (PR 4.5): no Add to calendar, whose file is for live posts. */
  readonly preview?: boolean;
  /** The parent of the post's category when that is a subcategory (from the taxonomy). */
  readonly categoryParent?: BlogTerm | undefined;
  readonly images: BlogImageUrl | null;
  readonly products: ReadonlyMap<string, ShelfCard>;
  /** Other posts of the same category (or of the blog), without this one. */
  readonly more: readonly BlogCard[];
  /** The server's clock when the page was drawn (has the event ended?). */
  readonly nowMs: number;
}) {
  const t = useTranslations('blog');
  const trail: Crumb[] = postTrail(post, categoryParent, { blog: t('title'), events: t('events') });
  const cover =
    post.cover === undefined || images?.(post.cover.imageId, 'large') === undefined ? null : (
      <figure className="bl-figure bl-lead">
        <BlogPicture imageId={post.cover.imageId} alt={post.cover.alt} images={images} wide eager />
      </figure>
    );
  return (
    <div className="bl">
      <article className="bl-post">
        <Crumbs trail={trail} current={post.title} />
        <header className="bl-phead">
          {post.fromSeller ? <p className="bl-kicker">{t('from-seller')}</p> : null}
          <h1>
            <bdi>{post.title}</bdi>
          </h1>
          <PostMeta post={{ ...post, fromSeller: false }} minutes={readingMinutes(post)} />
        </header>
        {post.event === undefined ? null : (
          <EventBox post={post} event={post.event} nowMs={nowMs} calendar={!preview} />
        )}
        {cover}
        <div className="bl-body">
          {post.body.map((block, i) => (
            <Block key={i} block={block} images={images} products={products} />
          ))}
        </div>
        {post.tags.length === 0 ? null : (
          <nav className="bl-chips tags" aria-label={t('tags')}>
            <ul>
              {post.tags.map((tag) => (
                <li key={tag.id}>
                  <Link href={blogTagHref(tag.slug)}>
                    <bdi>{tag.name}</bdi>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </article>
      {more.length === 0 ? null : (
        <section className="bl-more" aria-labelledby="bl-more-h">
          <h2 id="bl-more-h">
            <bdi>
              {post.category === undefined
                ? t('more-posts')
                : t('more-in', { name: post.category.name })}
            </bdi>
          </h2>
          <ul className="bl-grid">
            {more.map((card) => (
              <li key={card.id}>
                <PostCard post={card} images={images} headingLevel={3} nowMs={nowMs} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
