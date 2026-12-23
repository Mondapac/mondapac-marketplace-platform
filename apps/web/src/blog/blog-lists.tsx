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
  blogListHref,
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
}

/** The list itself: the grid and the pager, or the empty state that fits the page. */
function ListBody({
  list,
  images,
  href,
  empty,
}: {
  readonly list: BlogPage;
  readonly images: BlogImageUrl | null;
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
      <PostGrid posts={list.items} images={images} firstPage={list.page === 1} />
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
        <h1 dir="auto">{title}</h1>
        {intro === undefined ? null : (
          <p className="bl-intro" dir="auto">
            {intro}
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
                  <PostCard post={post} images={images} headingLevel={3} compact />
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
export function BlogEvents({ list, chips, images }: ListShared) {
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
        href={(page) => `/blog/events${page > 1 ? `?page=${page}` : ''}`}
        empty={{ title: t('events-none'), body: t('events-none-body'), whole: false }}
      />
    </div>
  );
}

/** `/blog/category/<slug>`: its description and cover, its subcategories as chips, its posts. */
export function BlogCategoryPage({
  category,
  list,
  chips,
  images,
}: ListShared & { readonly category: BlogCategory }) {
  const t = useTranslations('blog');
  const top = category.parent ?? category;
  const trail: Crumb[] = [
    { href: '/', label: t('home') },
    { href: blogListHref(), label: t('title') },
    ...(category.parent === undefined
      ? []
      : [{ href: blogCategoryHref(category.parent.slug), label: category.parent.name }]),
  ];
  const cover =
    category.coverImageId === undefined ||
    images?.(category.coverImageId, 'large') === undefined ? null : (
      <BlogPicture imageId={category.coverImageId} alt="" images={images} wide eager />
    );
  return (
    <div className="bl">
      <Crumbs trail={trail} current={category.name} />
      <header className={`bl-head${cover === null ? '' : ' with-cover'}`}>
        {cover === null ? null : <div className="bl-hcover">{cover}</div>}
        <div>
          <h1 dir="auto">{category.name}</h1>
          {category.description === undefined ? null : (
            <p className="bl-intro" dir="auto">
              {category.description}
            </p>
          )}
        </div>
      </header>
      <CategoryChips chips={chips} current={{ kind: 'category', id: top.id }} />
      {category.subcategories.length === 0 ? null : (
        <nav className="bl-chips sub" aria-label={t('subcategories', { name: category.name })}>
          <ul>
            <li>
              <Link href={blogCategoryHref(category.slug)} aria-current="page">
                {t('all-in', { name: category.name })}
              </Link>
            </li>
            {category.subcategories.map((sub) => (
              <li key={sub.id}>
                <Link href={blogCategoryHref(sub.slug)} dir="auto">
                  {sub.name}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <ListBody
        list={list}
        images={images}
        href={(page) => blogCategoryHref(category.slug, page)}
        empty={{ title: t('empty-here'), body: t('empty-here-body'), whole: false }}
      />
    </div>
  );
}

/** `/blog/tag/<slug>`: the posts of a tag (and the tags merged into it). Never indexed. */
export function BlogTagPage({ tag, list, chips, images }: ListShared & { readonly tag: BlogTag }) {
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
        href={(page) =>
          `/blog/tag/${encodeURIComponent(tag.slug)}${page > 1 ? `?page=${page}` : ''}`
        }
        empty={{ title: t('empty-here'), body: t('empty-here-body'), whole: false }}
      />
    </div>
  );
}

/** A list read failed: the card with Try again (nothing was changed). */
export function BlogFailed({ onRetry }: { readonly onRetry?: () => void }) {
  const t = useTranslations('blog');
  return (
    <div className="bl">
      <h1 className="sr-only">{t('title')}</h1>
      <div className="shop-empty" role="alert">
        <Icon name="info" />
        <h2>{t('error-title')}</h2>
        <p>{t('error-body')}</p>
        {onRetry === undefined ? (
          <Link className="btn" href={blogListHref()}>
            {t('try-again')}
          </Link>
        ) : (
          <button className="btn" type="button" onClick={onRetry}>
            {t('try-again')}
          </button>
        )}
      </div>
    </div>
  );
}
