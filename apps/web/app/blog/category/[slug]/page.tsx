import { getTranslations } from 'next-intl/server';
import { notFound, permanentRedirect } from 'next/navigation';
import { BlogCategoryPage, BlogFailed } from '../../../../src/blog/blog-lists.tsx';
import {
  blogCategoryHref,
  blogPageNumber,
  subcategoriesOf,
} from '../../../../src/blog/blog-model.ts';
import {
  blogImages,
  loadBlogCategory,
  loadBlogChips,
  loadBlogList,
  loadBlogTaxonomy,
} from '../../../../src/blog/blog-source.ts';
import { pageMetadata } from '../../../../src/seo/metadata.ts';

interface Props {
  readonly params: Promise<{ slug: string }>;
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * The category of the path and the page asked for. A merged category or an old address sends the
 * reader on to the final category (308, the page kept); hidden, under a hidden parent, archived
 * or unknown is a 404.
 */
async function resolve({ params, searchParams }: Props) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const page = blogPageNumber(query['page']);
  const answer = await loadBlogCategory(slug);
  if (answer.kind === 'redirect') permanentRedirect(blogCategoryHref(answer.slug, page));
  if (answer.kind !== 'found') notFound();
  const category = answer.value;
  return { category, page, list: await loadBlogList({ page, category: category.slug }) };
}

export async function generateMetadata(props: Props) {
  const [{ category, page, list }, t] = await Promise.all([
    resolve(props),
    getTranslations('blog'),
  ]);
  return pageMetadata({
    name: category.seoTitle ?? category.name,
    description: category.seoDescription ?? category.description ?? t('intro'),
    path: blogCategoryHref(category.slug),
    page,
    // A category with nothing live, or a page past the end, stays out of the index.
    noindex: list.kind !== 'ok' || list.page.items.length === 0,
  });
}

export default async function BlogCategoryRoute(props: Props) {
  const [{ category, page, list }, chips, taxonomy, images] = await Promise.all([
    resolve(props),
    loadBlogChips(),
    loadBlogTaxonomy(),
    blogImages(),
  ]);
  if (list.kind === 'failed') return <BlogFailed retry={blogCategoryHref(category.slug, page)} />;
  return (
    <BlogCategoryPage
      category={category}
      siblings={
        category.parent === undefined ? undefined : subcategoriesOf(taxonomy, category.parent.id)
      }
      list={list.page}
      chips={chips}
      images={images}
      nowMs={Date.now()}
    />
  );
}
