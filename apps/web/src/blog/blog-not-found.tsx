import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { FocusTitle } from '../errors/focus-title.tsx';
import { blogListHref } from './blog-model.ts';

/**
 * An unknown, hidden, archived or withdrawn post, category or tag: one message for all of them
 * (it never says which), with the way back to the blog.
 */
export function BlogNotFound() {
  const t = useTranslations('blog');
  return (
    <div className="er">
      <div className="er-box">
        <div className="er-code num" aria-hidden="true">
          404
        </div>
        <FocusTitle>{t('not-found-title')}</FocusTitle>
        <p>{t('not-found-body')}</p>
        <div className="er-act">
          <Link className="btn" href={blogListHref()}>
            {t('all-posts')}
          </Link>
        </div>
      </div>
    </div>
  );
}
