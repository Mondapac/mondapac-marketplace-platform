import { useTranslations } from 'next-intl';
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { SliderView } from '../storefront/types.ts';

/**
 * The head row of a Peek or Cards slider (slider design v5, section 3): its title and See all, the
 * buttons beside them when there are any. Nothing when the slider has neither a title nor a link
 * and no buttons are given.
 */
export function SliderHeading({
  heading,
  titleId,
  children,
}: {
  readonly heading: SliderView['heading'];
  /** The id the section is named by. */
  readonly titleId: string;
  /** Buttons that move the row, drawn after the link. */
  readonly children?: ReactNode;
}) {
  const t = useTranslations('slider');
  const title = heading?.title;
  const href = heading?.href;
  if (title === undefined && href === undefined && children === undefined) return null;
  return (
    <div className="slrow-head">
      {title === undefined ? null : (
        <h2 id={titleId} dir="auto">
          {title}
        </h2>
      )}
      <div className="slrow-acts">
        {href === undefined ? null : (
          <Link
            className="slrow-all"
            href={href}
            {...(title === undefined ? {} : { 'aria-label': t('see-all-of', { title }) })}
          >
            {t('see-all')}
          </Link>
        )}
        {children}
      </div>
    </div>
  );
}
