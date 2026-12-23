import { notFound, permanentRedirect } from 'next/navigation';
import {
  blogPostHref,
  postProductIds,
  type BlogCard,
  type BlogPost,
  type BlogTerm,
} from '../../../src/blog/blog-model.ts';
import {
  blogImages,
  loadBlogList,
  loadBlogPost,
  loadBlogTaxonomy,
  loadPostProducts,
} from '../../../src/blog/blog-source.ts';
import { BlogPostPage } from '../../../src/blog/post-page.tsx';
import { pageMetadata } from '../../../src/seo/metadata.ts';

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
  const [post, images] = await Promise.all([resolve(props), blogImages()]);
  const image = post.cover === undefined ? undefined : images?.(post.cover.imageId, 'large');
  return pageMetadata({
    name: post.seoTitle ?? post.title,
    description: post.seoDescription ?? post.excerpt,
    path: blogPostHref(post.slug),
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

/** The parent of the post's category when that is a subcategory: Blog › parent › category. */
async function categoryParent(post: BlogPost): Promise<BlogTerm | undefined> {
  if (post.category === undefined) return undefined;
  const taxonomy = await loadBlogTaxonomy();
  const parentId = taxonomy.find((chip) => chip.id === post.category?.id)?.parentId;
  return parentId === undefined ? undefined : taxonomy.find((chip) => chip.id === parentId);
}

export default async function BlogPostRoute(props: Props) {
  const post = await resolve(props);
  const [images, products, more, parent] = await Promise.all([
    blogImages(),
    loadPostProducts(postProductIds(post.body)),
    morePosts(post),
    categoryParent(post),
  ]);
  return (
    <BlogPostPage
      post={post}
      images={images}
      products={products}
      more={more}
      nowMs={Date.now()}
      categoryParent={parent}
    />
  );
}
