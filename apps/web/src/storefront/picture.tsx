import type { ImgHTMLAttributes, Ref } from 'react';
import type { PictureSet } from './picture-set.ts';

/**
 * An uploaded picture: a `<picture>` with an AVIF and a WebP source ahead of the JPEG `<img>` when
 * it has a set, so a browser takes the newest format it knows and any other gets the JPEG. The
 * `<img>` carries everything else (alt, size, loading, error handling) and keeps the JPEG `src`.
 * Without a set (a ready-made placeholder) it is the plain `<img>` it always was.
 */
export function Picture({
  set,
  imgRef,
  ...img
}: Omit<ImgHTMLAttributes<HTMLImageElement>, 'srcSet' | 'sizes'> & {
  readonly set?: PictureSet | undefined;
  readonly imgRef?: Ref<HTMLImageElement>;
}) {
  if (set === undefined || set.sources.length === 0) return <img alt="" {...img} ref={imgRef} />;
  const tag = (
    <img
      alt=""
      {...img}
      ref={imgRef}
      {...(set.srcSet === undefined ? {} : { srcSet: set.srcSet })}
      {...(set.sizes === undefined ? {} : { sizes: set.sizes })}
    />
  );
  return (
    <picture>
      {set.sources.map((source) => (
        <source
          key={source.type}
          type={source.type}
          srcSet={source.srcSet}
          {...(set.sizes === undefined ? {} : { sizes: set.sizes })}
        />
      ))}
      {tag}
    </picture>
  );
}
