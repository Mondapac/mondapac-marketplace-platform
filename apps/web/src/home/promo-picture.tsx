import type { ImgHTMLAttributes, Ref } from 'react';
import type { WidePicture } from '../storefront/module-pictures.ts';

// The uploaded picture of a banner (page editor PR 2.4): a `<picture>` that gives a phone its own
// tall picture when the upload has one, and every browser the lightest format it knows. The
// breakpoint is written 699.98px, as every other media query of the site is.
const PHONE = '(max-width: 699.98px)';

export function PromoPicture({ picture }: { readonly picture: WidePicture }) {
  return (
    <div className="promo-pic">
      <PhoneFirstPicture picture={picture} loading="lazy" />
    </div>
  );
}

/** The `<picture>` itself; a slide of the slider module draws the same. */
export function PhoneFirstPicture({
  picture: { src, alt, phone, set },
  imgRef,
  ...img
}: Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'alt' | 'srcSet' | 'sizes'> & {
  readonly picture: WidePicture;
  readonly imgRef?: Ref<HTMLImageElement>;
}) {
  return (
    <picture>
      {phone === undefined
        ? null
        : [
            ...(phone.set?.sources ?? []).map((source) => (
              <source
                key={`p-${source.type}`}
                media={PHONE}
                type={source.type}
                srcSet={source.srcSet}
                sizes="100vw"
              />
            )),
            <source
              key="p-jpeg"
              media={PHONE}
              srcSet={phone.set?.srcSet ?? phone.src}
              sizes="100vw"
            />,
          ]}
      {(set?.sources ?? []).map((source) => (
        <source
          key={source.type}
          type={source.type}
          srcSet={source.srcSet}
          {...(set?.sizes === undefined ? {} : { sizes: set.sizes })}
        />
      ))}
      <img
        {...img}
        ref={imgRef}
        src={src}
        alt={alt}
        {...(set?.srcSet === undefined ? {} : { srcSet: set.srcSet })}
        {...(set?.sizes === undefined ? {} : { sizes: set.sizes })}
      />
    </picture>
  );
}
