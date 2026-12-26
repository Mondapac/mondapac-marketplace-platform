import { getTranslations } from 'next-intl/server';
import { notFound, permanentRedirect } from 'next/navigation';
import { BlogFailed, BlogTagPage } from '../../../../../src/blog/blog-lists.tsx';
import { blogPageNumber, blogTagHref } from '../../../../../src/blog/blog-model.ts';
import {
  blogImages,
  loadBlogChips,
  loadBlogList,
  loadBlogTag,
} from '../../../../../src/blog/blog-source.ts';
import { pageMetadata } from '../../../../../src/seo/metadata.ts';

interface Props {
  readonly params: Promise<{ slug: string }>;
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** The tag of the path; a merged tag or an old address sends the reader on (308), else 404. */
async function resolve({ params, searchParams }: Props) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const page = blogPageNumber(query['page']);
  const answer = await loadBlogTag(slug);
  if (answer.kind === 'redirect') permanentRedirect(blogTagHref(answer.slug, page));
  if (answer.kind !== 'found') notFound();
  const tag = answer.value;
  return { tag, page, list: await loadBlogList({ page, tag: tag.slug }) };
}

export async function generateMetadata(props: Props) {
  const [{ tag, page }, t] = await Promise.all([resolve(props), getTranslations('blog')]);
  // Tag pages are never indexed (blog decision, Oct 2026); their links are still followed.
  return pageMetadata({
    name: t('tag-title', { name: tag.name }),
    description: tag.description ?? t('intro'),
    path: blogTagHref(tag.slug),
    page,
    noindex: true,
  });
}

export default async function BlogTagRoute(props: Props) {
  const [{ tag, page, list }, chips, images] = await Promise.all([
    resolve(props),
    loadBlogChips(),
    blogImages(),
  ]);
  if (list.kind === 'failed') return <BlogFailed retry={blogTagHref(tag.slug, page)} />;
  return (
    <BlogTagPage tag={tag} list={list.page} chips={chips} images={images} nowMs={Date.now()} />
  );
}
