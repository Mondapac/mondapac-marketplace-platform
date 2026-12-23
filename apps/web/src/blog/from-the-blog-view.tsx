import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { blogListHref, type BlogCard, type BlogImageUrl } from './blog-model.ts';
import { PostCard } from './blog-parts.tsx';

// The "From the blog" section of a product or brand page (blog upgrade PR 4.6) for posts already
// read; ./from-the-blog.tsx reads them on the server and streams this in.

/** The section for posts already read; nothing at all when there are none. */
export function FromTheBlogView({
  posts,
  images,
  nowMs,
  headingId,
}: {
  readonly posts: readonly BlogCard[];
  readonly images: BlogImageUrl | null;
  /** The server's clock when the section was drawn: a past event is marked Ended. */
  readonly nowMs: number;
  readonly headingId: string;
}) {
  const t = useTranslations('blog');
  if (posts.length === 0) return null;
  return (
    <section className="bl-from" aria-labelledby={headingId}>
      <div className="bl-from-head">
        <h2 id={headingId}>{t('from-blog')}</h2>
        <Link href={blogListHref(1)} className="bl-from-all">
          {t('all-posts')}
        </Link>
      </div>
      <ul className="bl-grid">
        {posts.map((post) => (
          <li key={post.id}>
            <PostCard post={post} images={images} headingLevel={3} nowMs={nowMs} />
          </li>
        ))}
      </ul>
    </section>
  );
}
