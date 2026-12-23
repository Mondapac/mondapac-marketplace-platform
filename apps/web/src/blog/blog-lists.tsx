import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { BrowseCrumb } from '../catalog/browse-crumb.tsx';
import { Crumbs, type Crumb } from '../catalog/results.tsx';
import { Icon } from '../icons/icon.tsx';
import {
  BlogPager,
  BlogPicture,
  CategoryChips,
  PostCard,
  PostGrid,
  type ChipCurrent,
} from './blog-parts.tsx';
import {
  blogCategoryHref,
  blogEventsHref,
  blogListHref,
  blogTagHref,
  type BlogCard,
  type BlogCategory,
  type BlogCategoryChip,
  type BlogImageUrl,
  type BlogPage,
  type BlogTag,
} from './blog-model.ts';

// The list pages of the blog (spec section 8): `/blog` (featured post, chips, grid, upcoming
// events), `/blog/events`, `/blog/category/<slug>` (description, cover, subcategory chips) and
// `/blog/tag/<slug>`. Each has its empty state and its pager; a page past the end offers the
// first page.

interface ListShared {
  readonly list: BlogPage;
  readonly chips: readonly BlogCategoryChip[];
  readonly images: BlogImageUrl | null;
  /** The server's clock when the page was drawn: a past event is marked Ended. */
  readonly nowMs?: number | undefined;
}

/** The list itself: the grid and the pager, or the empty state that fits the page. */
function ListBody({
  list,
  images,
  href,
  empty,
  nowMs,
}: {
  readonly list: BlogPage;
  readonly images: BlogImageUrl | null;
  readonly nowMs: number | undefined;
  readonly href: (page: number) => string;
  readonly empty: { readonly title: string; readonly body: string; readonly whole: boolean };
}) {
  const t = useTranslations('blog');
  if (list.items.length === 0 && list.page > 1)
    return (
      <div className="shop-empty">
        <Icon name="book" />
        <h2>{t('page-empty')}</h2>
        <Link className="btn ghost" href={href(1)}>
          {t('first-page')}
        </Link>
      </div>
    );
  if (list.items.length === 0)
    return (
      <div className="shop-empty">
        <Icon name="book" />
        <h2>{empty.title}</h2>
        <p>{empty.body}</p>
        {empty.whole ? (
          <BrowseCrumb className="btn" label={t('browse-products')} />
        ) : (
          <Link className="btn" href={blogListHref()}>
            {t('all-posts')}
          </Link>
        )}
      </div>
    );
  return (
    <>
      <PostGrid posts={list.items} images={images} firstPage={list.page === 1} nowMs={nowMs} />
      <BlogPager page={list.page} hasMore={list.hasMore} href={href} />
    </>
  );
}

function Head({
  trail,
  title,
  intro,
  chips,
  current,
}: {
  readonly trail: readonly Crumb[];
  readonly title: string;
  readonly intro?: string | undefined;
  readonly chips: readonly BlogCategoryChip[];
  readonly current: ChipCurrent;
}) {
  return (
    <>
      <Crumbs trail={trail} current={title} />
      <header className="bl-head">
        <h1>
          <bdi>{title}</bdi>
        </h1>
        {intro === undefined ? null : (
          <p className="bl-intro">
            <bdi>{intro}</bdi>
          </p>
        )}
      </header>
      <CategoryChips chips={chips} current={current} />
    </>
  );
}

/** `/blog`: every published post, featured first, with the upcoming events beside them. */
export function BlogIndex({
  list,
  chips,
  images,
  upcoming,
  nowMs,
}: ListShared & { readonly upcoming: readonly BlogCard[] }) {
  const t = useTranslations('blog');
  return (
    <div className="bl">
      <Head
        trail={[{ href: '/', label: t('home') }]}
        title={t('title')}
        intro={t('intro')}
        chips={chips}
        current={{ kind: 'all' }}
      />
      <div className={upcoming.length > 0 && list.page === 1 ? 'bl-split' : undefined}>
        <div className="bl-main">
          <ListBody
            list={list}
            images={images}
            nowMs={nowMs}
            href={blogListHref}
            empty={{ title: t('none-title'), body: t('none-body'), whole: true }}
          />
        </div>
        {upcoming.length > 0 && list.page === 1 ? (
          <aside className="bl-aside" aria-labelledby="bl-upcoming">
            <h2 id="bl-upcoming">{t('upcoming')}</h2>
            <ul>
              {upcoming.slice(0, 4).map((post) => (
                <li key={post.id}>
                  <PostCard post={post} images={images} headingLevel={3} compact nowMs={nowMs} />
                </li>
              ))}
            </ul>
          </aside>
        ) : null}
      </div>
    </div>
  );
}

/** `/blog/events`: event posts, newest first. */
export function BlogEvents({ list, chips, images, nowMs }: ListShared) {
  const t = useTranslations('blog');
  return (
    <div className="bl">
      <Head
        trail={[
          { href: '/', label: t('home') },
          { href: blogListHref(), label: t('title') },
        ]}
        title={t('events')}
        intro={t('events-intro')}
        chips={chips}
        current={{ kind: 'events' }}
      />
      <ListBody
        list={list}
        images={images}
        nowMs={nowMs}
        href={blogEventsHref}
        empty={{ title: t('events-none'), body: t('events-none-body'), whole: false }}
      />
    </div>
  );
}

/**
 * `/blog/category/<slug>`: its description and cover, the subcategory row, its posts. On a top
 * category the row is "All <name>" (current) and its subcategories; on a subcategory it is the
 * same row of its parent, "All <parent>" and the siblings, with this subcategory current.
 */
export function BlogCategoryPage({
  category,
  siblings,
  list,
  chips,
  images,
  nowMs,
}: ListShared & {
  readonly category: BlogCategory;
  /** The parent's subcategories, for a subcategory page (from the taxonomy). */
  readonly siblings?: readonly BlogCategoryChip[];
}) {
  const t = useTranslations('blog');
  const parent = category.parent;
  const top = parent ?? category;
  // The page's own subcategory is always in the row, even with no live post (the taxonomy keeps
  // only categories that hold one), so the reader sees where they are.
  const listed = parent === undefined ? category.subcategories : (siblings ?? []);
  const subs =
    parent === undefined || listed.some((sub) => sub.id === category.id)
      ? listed
      : [...listed, { ...category, parentId: parent.id }];
  const trail: Crumb[] = [
    { href: '/', label: t('home') },
    { href: blogListHref(), label: t('title') },
    ...(parent === undefined ? [] : [{ href: blogCategoryHref(parent.slug), label: parent.name }]),
  ];
  const cover =
    category.coverImageId === undefined ||
    images?.(category.coverImageId, 'large') === undefined ? null : (
      <BlogPicture imageId={category.coverImageId} alt="" images={images} wide eager />
    );
  const mark = (on: boolean) => (on ? ({ 'aria-current': 'page' } as const) : {});
  return (
    <div className="bl">
      <Crumbs trail={trail} current={category.name} />
      <header className={`bl-head${cover === null ? '' : ' with-cover'}`}>
        {cover === null ? null : <div className="bl-hcover">{cover}</div>}
        <div>
          <h1>
            <bdi>{category.name}</bdi>
          </h1>
          {category.description === undefined ? null : (
            <p className="bl-intro">
              <bdi>{category.description}</bdi>
            </p>
          )}
        </div>
      </header>
      <CategoryChips
        chips={chips}
        current={{ kind: 'category', id: top.id, within: parent !== undefined }}
      />
      {subs.length === 0 ? null : (
        <nav className="bl-chips sub" aria-label={t('subcategories', { name: top.name })}>
          <ul>
            <li>
              <Link href={blogCategoryHref(top.slug)} {...mark(parent === undefined)}>
                {t('all-in', { name: top.name })}
              </Link>
            </li>
            {subs.map((sub) => (
              <li key={sub.id}>
                <Link href={blogCategoryHref(sub.slug)} {...mark(sub.id === category.id)}>
                  <bdi>{sub.name}</bdi>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <ListBody
        list={list}
        images={images}
        nowMs={nowMs}
        href={(page) => blogCategoryHref(category.slug, page)}
        empty={{ title: t('empty-here'), body: t('empty-here-body'), whole: false }}
      />
    </div>
  );
}

/** `/blog/tag/<slug>`: the posts of a tag (and the tags merged into it). Never indexed. */
export function BlogTagPage({
  tag,
  list,
  chips,
  images,
  nowMs,
}: ListShared & { readonly tag: BlogTag }) {
  const t = useTranslations('blog');
  return (
    <div className="bl">
      <Head
        trail={[
          { href: '/', label: t('home') },
          { href: blogListHref(), label: t('title') },
        ]}
        title={t('tag-title', { name: tag.name })}
        intro={tag.description}
        chips={chips}
        current={{ kind: 'none' }}
      />
      <ListBody
        list={list}
        images={images}
        nowMs={nowMs}
        href={(page) => blogTagHref(tag.slug, page)}
        empty={{ title: t('empty-here'), body: t('empty-here-body'), whole: false }}
      />
    </div>
  );
}

/**
 * A list read failed: the card with Try again (nothing was changed). Try again reads the same
 * page once more: `retry` is the page's own address (a full load, so the server reads again);
 * the error boundary passes `onRetry` instead.
 */
export function BlogFailed({
  retry,
  onRetry,
}: {
  readonly retry?: string;
  readonly onRetry?: () => void;
}) {
  const t = useTranslations('blog');
  return (
    <div className="bl">
      <h1 className="sr-only">{t('title')}</h1>
      <div className="shop-empty" role="alert">
        <Icon name="info" />
        <h2>{t('error-title')}</h2>
        <p>{t('error-body')}</p>
        {onRetry === undefined ? (
          <a className="btn" href={retry ?? blogListHref()}>
            {t('try-again')}
          </a>
        ) : (
          <button className="btn" type="button" onClick={onRetry}>
            {t('try-again')}
          </button>
        )}
      </div>
    </div>
  );
}
