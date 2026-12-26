import { getTranslations } from 'next-intl/server';
import { BlogEvents, BlogFailed } from '../../../../src/blog/blog-lists.tsx';
import { BLOG_FEED_PATH } from '../../../../src/blog/blog-feed.ts';
import { blogEventsHref, blogPageNumber } from '../../../../src/blog/blog-model.ts';
import { blogImages, loadBlogChips, loadBlogList } from '../../../../src/blog/blog-source.ts';
import { pageMetadata } from '../../../../src/seo/metadata.ts';

interface Props {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const pageOf = async ({ searchParams }: Props) => blogPageNumber((await searchParams)['page']);

export async function generateMetadata(props: Props) {
  const page = await pageOf(props);
  const [t, list] = await Promise.all([
    getTranslations('blog'),
    loadBlogList({ kind: 'event', page }),
  ]);
  return pageMetadata({
    name: t('events'),
    description: t('events-intro'),
    path: '/blog/events',
    page,
    feed: { path: BLOG_FEED_PATH, title: t('feed') },
    noindex: list.kind !== 'ok' || list.page.items.length === 0,
  });
}

/** `/blog/events`: the event posts, newest first. */
export default async function BlogEventsRoute(props: Props) {
  const page = await pageOf(props);
  const [list, chips, images] = await Promise.all([
    loadBlogList({ kind: 'event', page }),
    loadBlogChips(),
    blogImages(),
  ]);
  if (list.kind === 'failed') return <BlogFailed retry={blogEventsHref(page)} />;
  return <BlogEvents list={list.page} chips={chips} images={images} nowMs={Date.now()} />;
}
