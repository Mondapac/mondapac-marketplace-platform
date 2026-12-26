import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { postProductIds, type BlogPost, type BlogTerm } from '../../../src/blog/blog-model.ts';
import { loadBlogTaxonomy, loadPostProducts } from '../../../src/blog/blog-source.ts';
import { BlogPostPage } from '../../../src/blog/post-page.tsx';
import { PreviewBar } from '../../../src/blog-preview/preview-bar.tsx';
import { postPreviewToken } from '../../../src/blog-preview/preview-model.ts';
import { previewImages, readPostPreview } from '../../../src/blog-preview/preview-source.ts';
import { BLOG_PREVIEW_PATH } from '../../../src/page-preview/frame-origins.ts';
import { ForgetPreviewToken } from '../../../src/page-preview/forget-token.tsx';

export const dynamic = 'force-dynamic';

interface Props {
  readonly searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

const tokenOf = async (searchParams: Props['searchParams']) => {
  const raw = (await searchParams)?.['token'];
  return postPreviewToken(Array.isArray(raw) ? undefined : raw);
};

/**
 * Never indexed, whatever the Market's indexing switch says (the proxy also sends the header). The
 * tab is named "Preview: <title>"; the read is the page's own (cached for the request), so the
 * token is still spent once.
 */
export async function generateMetadata({ searchParams }: Props = {}): Promise<Metadata> {
  const robots = { index: false, follow: false };
  const t = await getTranslations('blog-preview');
  const token = await tokenOf(searchParams);
  const read = token === null ? null : await readPostPreview(token);
  if (read?.kind !== 'post') return { robots, title: t('label') };
  return { robots, title: { absolute: t('tab-title', { title: read.post.title }) } };
}

/**
 * The blog post preview (blog upgrade PR 4.5): one version of one post, opened by the post editor's
 * Preview in a new tab with a one-time token. The token is spent by the read, then the post is
 * drawn with the same parser and the same post page as its public route, so what the admin sees is
 * what buyers would see. Pictures load through the preview picture route with the key the spend
 * minted; product cards are the public reads. "More in" is left out: it lists live posts only.
 */
export default async function BlogPreviewRoute({ searchParams }: Props = {}) {
  const token = await tokenOf(searchParams);
  const t = await getTranslations('blog-preview');
  if (token === null) return <PreviewEnded title={t('ended-title')} body={t('ended-body')} />;
  const read = await readPostPreview(token);
  if (read.kind === 'ended') {
    return <PreviewEnded title={t('ended-title')} body={t('ended-body')} />;
  }
  if (read.kind === 'failed') return <PreviewEnded title={t('label')} body={t('failed')} />;
  const [images, products, parent] = await Promise.all([
    previewImages(read.images),
    loadPostProducts(postProductIds(read.post.body)),
    categoryParent(read.post),
  ]);
  return (
    <>
      <ForgetPreviewToken path={BLOG_PREVIEW_PATH} />
      <PreviewBar state={read.state} versionNo={read.versionNo} />
      <BlogPostPage
        post={read.post}
        images={images}
        products={products}
        more={[]}
        nowMs={Date.now()}
        categoryParent={parent}
        preview
      />
    </>
  );
}

/** The parent of the post's category when that is a subcategory, as the public post page. */
async function categoryParent(post: BlogPost): Promise<BlogTerm | undefined> {
  if (post.category === undefined) return undefined;
  const taxonomy = await loadBlogTaxonomy();
  const parentId = taxonomy.find((chip) => chip.id === post.category?.id)?.parentId;
  return parentId === undefined ? undefined : taxonomy.find((chip) => chip.id === parentId);
}

function PreviewEnded({ title, body }: { readonly title: string; readonly body: string }) {
  return (
    <article className="state">
      <ForgetPreviewToken path={BLOG_PREVIEW_PATH} />
      <h1>{title}</h1>
      <p>{body}</p>
    </article>
  );
}
