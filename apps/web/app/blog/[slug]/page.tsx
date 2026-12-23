import { getTranslations } from 'next-intl/server';
import { notFound, permanentRedirect } from 'next/navigation';
import {
  blogPostHref,
  postProductIds,
  type BlogCard,
  type BlogPost,
} from '../../../src/blog/blog-model.ts';
import {
  blogImages,
  loadBlogList,
  loadBlogPost,
  loadPostProducts,
} from '../../../src/blog/blog-source.ts';
import { blogPostStructuredData } from '../../../src/blog/blog-structured-data.ts';
import { BlogPostPage, postTrail } from '../../../src/blog/post-page.tsx';
import { JsonLd } from '../../../src/seo/json-ld.tsx';
import { canonicalOf, pageMetadata, requestOrigin } from '../../../src/seo/metadata.ts';
import { loadSiteSeo } from '../../../src/seo/seo-settings.ts';
import { BLOG_FEED_PATH } from '../../../src/blog/blog-feed.ts';

interface Props {
  readonly params: Promise<{ slug: string }>;
}

/** How many other posts "More in <category>" shows. */
const MORE = 3;

/**
 * The live post of the path. An old address of a post sends the reader on (308); an unknown post,
 * or one taken off the site, is a 404 (one message for both: the page never says which).
 */
async function resolve({ params }: Props): Promise<BlogPost> {
  const { slug } = await params;
  const answer = await loadBlogPost(slug);
  if (answer.kind === 'redirect') permanentRedirect(blogPostHref(answer.slug));
  if (answer.kind !== 'found') notFound();
  return answer.value;
}

export async function generateMetadata(props: Props) {
  const [post, images, t] = await Promise.all([
    resolve(props),
    blogImages(),
    getTranslations('blog'),
  ]);
  const image = post.cover === undefined ? undefined : images?.(post.cover.imageId, 'large');
  return pageMetadata({
    name: post.seoTitle ?? post.title,
    description: post.seoDescription ?? post.excerpt,
    path: blogPostHref(post.slug),
    feed: { path: BLOG_FEED_PATH, title: t('feed') },
    ...(image === undefined ? {} : { image }),
  });
}

/** Other live posts of the post's category (or of the whole blog), without the post itself. */
async function morePosts(post: BlogPost): Promise<readonly BlogCard[]> {
  const list = await loadBlogList({
    page: 1,
    ...(post.category === undefined ? {} : { category: post.category.slug }),
  });
  return list.kind === 'ok'
    ? list.page.items.filter((card) => card.id !== post.id).slice(0, MORE)
    : [];
}

/**
 * The post's structured data (BlogPosting, NewsArticle or Event, and the BreadcrumbList of the
 * visible crumbs); none without a listed host, where no absolute URL can be given.
 */
async function structuredData(post: BlogPost, images: Awaited<ReturnType<typeof blogImages>>) {
  const [origin, t, store, site] = await Promise.all([
    requestOrigin(),
    getTranslations('blog'),
    getTranslations('store'),
    loadSiteSeo(),
  ]);
  if (origin === undefined) return null;
  const url = canonicalOf({ path: blogPostHref(post.slug) }, origin);
  if (url === undefined) return null;
  const trail = postTrail(post, { home: t('home'), blog: t('title'), events: t('events') });
  return blogPostStructuredData(post, {
    origin,
    url,
    store: site.siteName ?? store('title'),
    images,
    crumbs: [...trail.map((step) => ({ name: step.label, path: step.href })), { name: post.title }],
  });
}

export default async function BlogPostRoute(props: Props) {
  const post = await resolve(props);
  const [images, products, more] = await Promise.all([
    blogImages(),
    loadPostProducts(postProductIds(post.body)),
    morePosts(post),
  ]);
  return (
    <>
      <JsonLd data={await structuredData(post, images)} />
      <BlogPostPage
        post={post}
        images={images}
        products={products}
        more={more}
        nowMs={Date.now()}
      />
    </>
  );
}
