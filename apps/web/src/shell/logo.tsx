import Link from 'next/link';
import { ICON_PATHS } from '../icons/icon-paths.tsx';
import type { SiteLogo, SiteLogoPicture } from '../storefront/site-logo.ts';

function Pic({
  picture,
  alt,
  className,
  priority,
}: {
  readonly picture: SiteLogoPicture;
  readonly alt: string;
  readonly className: string;
  readonly priority: boolean;
}) {
  return (
    <picture>
      {picture.sources.map((source) => (
        <source key={source.type} type={source.type} srcSet={source.srcSet} />
      ))}
      <img
        className={className}
        src={picture.src}
        srcSet={picture.srcSet}
        alt={alt}
        width={picture.width}
        height={picture.height}
        decoding="async"
        {...(priority ? { fetchPriority: 'high' as const } : {})}
      />
    </picture>
  );
}

/**
 * The store's logo: the admin's picture when there is one (header: the main logo, on a phone the
 * small mark when it has one; footer: its own logo, else the main one), otherwise the built-in
 * leaf icon and the store name. The picture keeps its own colours. Its alt text is the admin's
 * description, or the store name.
 */
export function Logo({
  name,
  href,
  logo,
  place = 'header',
}: {
  readonly name: string;
  readonly href?: string;
  readonly logo?: SiteLogo | undefined;
  readonly place?: 'header' | 'footer';
}) {
  const wide = place === 'footer' ? (logo?.footer ?? logo?.main) : logo?.main;
  const mark = place === 'header' ? logo?.mark : null;
  const alt = logo?.altText ?? name;
  const content =
    wide === null || wide === undefined ? (
      <>
        <i>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {ICON_PATHS.leaf}
          </svg>
        </i>
        {name}
      </>
    ) : (
      <>
        <Pic
          picture={wide}
          alt={alt}
          className={mark ? 'logo-img logo-wide' : 'logo-img'}
          priority={place === 'header'}
        />
        {mark ? <Pic picture={mark} alt={alt} className="logo-img logo-mark" priority /> : null}
      </>
    );
  return href ? (
    <Link href={href} className="logo">
      {content}
    </Link>
  ) : (
    <div className="logo">{content}</div>
  );
}
