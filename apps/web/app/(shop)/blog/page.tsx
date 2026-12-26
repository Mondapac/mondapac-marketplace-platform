import { getTranslations } from 'next-intl/server';
import { BlogFailed, BlogIndex } from '../../../src/blog/blog-lists.tsx';
import { BLOG_FEED_PATH } from '../../../src/blog/blog-feed.ts';
import { blogListHref, blogPageNumber } from '../../../src/blog/blog-model.ts';
import {
  blogImages,
  loadBlogChips,
  loadBlogList,
  loadUpcomingEvents,
} from '../../../src/blog/blog-source.ts';
import { pageMetadata } from '../../../src/seo/metadata.ts';

interface Props {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const pageOf = async ({ searchParams }: Props) => blogPageNumber((await searchParams)['page']);

export async function generateMetadata(props: Props) {
  const page = await pageOf(props);
  const [t, list] = await Promise.all([getTranslations('blog'), loadBlogList({ page })]);
  // A blog with nothing to list, or a page past the end, stays out of the index.
  return pageMetadata({
    name: t('title'),
    description: t('intro'),
    path: '/blog',
    page,
    feed: { path: BLOG_FEED_PATH, title: t('feed') },
    noindex: list.kind !== 'ok' || list.page.items.length === 0,
  });
}

/** `/blog`: the featured post, the category chips, the grid of posts and the upcoming events. */
export default async function BlogRoute(props: Props) {
  const page = await pageOf(props);
  const [list, chips, upcoming, images] = await Promise.all([
    loadBlogList({ page }),
    loadBlogChips(),
    page === 1 ? loadUpcomingEvents() : Promise.resolve([]),
    blogImages(),
  ]);
  if (list.kind === 'failed') return <BlogFailed retry={blogListHref(page)} />;
  return (
    <BlogIndex
      list={list.page}
      chips={chips}
      images={images}
      upcoming={upcoming}
      nowMs={Date.now()}
    />
  );
}
