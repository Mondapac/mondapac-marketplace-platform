import { previewUrl } from './types.ts';

/** A search result as Google roughly shows it: address line, blue title, grey description. */
export function GooglePreview({
  address,
  title,
  description,
}: {
  readonly address: string;
  readonly title: string;
  readonly description: string;
}) {
  return (
    <div
      dir="ltr"
      className="flex max-w-xl flex-col gap-1 rounded-md border border-line bg-surface p-4 text-start"
    >
      <span className="truncate text-xs text-fg-muted">{address}</span>
      <span className="line-clamp-1 text-lg leading-snug text-link">{title}</span>
      <span className="line-clamp-2 text-sm text-fg-secondary">{description}</span>
    </div>
  );
}

/** A link card as chat apps and social networks show it: the picture, the site, the title. */
export function SharePreview({
  imageId,
  imageSrc,
  alt,
  site,
  title,
  description,
  emptyLabel,
}: {
  readonly imageId: string | null;
  /** The picture's address when it is not an SEO image (a blog cover from the media library). */
  readonly imageSrc?: string;
  readonly alt: string;
  readonly site: string;
  readonly title: string;
  readonly description: string;
  readonly emptyLabel: string;
}) {
  return (
    <div
      dir="ltr"
      className="flex w-full max-w-sm flex-col overflow-hidden rounded-md border border-line bg-surface text-start"
    >
      {imageId === null ? (
        <div className="flex aspect-[1200/630] items-center justify-center bg-muted px-4 text-center text-sm text-fg-muted">
          {emptyLabel}
        </div>
      ) : (
        <img
          src={imageSrc ?? previewUrl(imageId, 'share')}
          alt={alt}
          className="aspect-[1200/630] w-full object-cover"
        />
      )}
      <div className="flex flex-col gap-0.5 p-3">
        <span className="truncate text-xs text-fg-muted">{site}</span>
        <span className="line-clamp-1 text-sm font-medium text-fg">{title}</span>
        <span className="line-clamp-2 text-xs text-fg-secondary">{description}</span>
      </div>
    </div>
  );
}
