'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { objectPosition } from './slide-crop.ts';
import type { SliderTools } from './slider-tools.ts';
import type { Slide, SlideBackground, SliderDisplay, TextSide } from './slider-types.ts';

export type Device = 'phone' | 'tablet' | 'desktop';

/** The slide's frame by width and height, as on the buyer site (apps/web globals.css). */
const FRAME: Readonly<Record<Device, Readonly<Record<SliderDisplay['height'], string>>>> = {
  phone: { low: 'aspect-3/2', medium: 'aspect-6/5', high: 'aspect-1/1' },
  tablet: { low: 'aspect-3/1', medium: 'aspect-5/2', high: 'aspect-2/1' },
  desktop: { low: 'aspect-4/1', medium: 'aspect-3/1', high: 'aspect-12/5' },
};
/** Tokens that stand for the Appearance roles; `dark` stays dark in the panel's dark theme. */
const BACKGROUND: Readonly<Record<SlideBackground, string>> = {
  plain: 'bg-surface text-fg',
  soft: 'bg-muted text-fg',
  brand: 'bg-accent text-on-accent',
  dark: 'bg-showcase-admin text-on-showcase',
};
/** The shade behind a text on a picture: only on the text's side. */
const SHADE: Readonly<Record<TextSide, string>> = {
  start:
    'bg-linear-to-r from-showcase-admin/90 via-showcase-admin/60 to-transparent rtl:bg-linear-to-l',
  center: 'bg-showcase-admin/60',
  end: 'bg-linear-to-l from-showcase-admin/90 via-showcase-admin/60 to-transparent rtl:bg-linear-to-r',
};
const ALIGN: Readonly<Record<TextSide, string>> = {
  start: 'items-start text-start',
  center: 'items-center text-center',
  end: 'items-end text-end',
};
const PLACE: Readonly<Record<TextSide, string>> = {
  start: 'justify-start',
  center: 'justify-center',
  end: 'justify-end',
};

const filled = (text: string | null): string | null => {
  const trimmed = text?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
};

/** A picture of the drawing. One that cannot be loaded says so: an empty box looks like no picture. */
export function FramePicture({
  src,
  className,
  position,
}: {
  readonly src: string;
  readonly className: string;
  readonly position?: string;
}) {
  const t = useTranslations('content.sliders.preview');
  // The address that failed, so another picture is tried afresh.
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === src) {
    return (
      <span
        className={`${className} flex items-center justify-center bg-muted p-2 text-center text-sm text-fg-muted`}
      >
        {t('picture-failed')}
      </span>
    );
  }
  return (
    <img
      src={src}
      alt=""
      className={className}
      style={position === undefined ? undefined : { objectPosition: position }}
      onError={() => setFailed(src)}
    />
  );
}

/** One slide drawn from the draft, with nothing in it to press. */
export function SlideFrame({
  slide,
  device,
  height,
  tools,
}: {
  readonly slide: Slide;
  readonly device: Device;
  readonly height: SliderDisplay['height'];
  readonly tools: SliderTools;
}) {
  const t = useTranslations('content.sliders.preview');
  const { picture, style, textSide } = slide;
  const phone = device === 'phone';
  // A phone shows the slide's phone picture when it has one; every picture keeps its point in view.
  const own = phone && picture !== null ? picture.phone : null;
  // Every picture fills its place and is cut to it, a ready-made one too: the site does the same.
  const image = (className: string) =>
    picture === null ? null : (
      <FramePicture
        src={own === null ? tools.pictureUrl(picture.ref) : tools.phonePictureUrl(own.ref)}
        className={className}
        position={objectPosition(own === null ? picture.focus : own.focus)}
      />
    );
  const frame = `relative w-full min-w-0 overflow-hidden rounded-lg border border-line ${FRAME[device][height]}`;

  if (style === 'picture-only') {
    return (
      <div className={`${frame} bg-muted`}>
        {picture === null ? (
          <p className="absolute inset-0 m-0 flex items-center justify-center p-4 text-center text-sm text-fg-muted">
            {t('no-picture')}
          </p>
        ) : (
          image('absolute inset-0 size-full object-cover')
        )}
        {slide.sponsored ? (
          <span className="absolute start-2 top-2 rounded-sm bg-surface px-1.5 py-0.5 text-xs text-fg">
            {t('sponsored')}
          </span>
        ) : null}
      </div>
    );
  }

  const headline = filled(slide.headline);
  const words = (
    <div className={`flex min-w-0 flex-col ${phone ? 'gap-1' : 'gap-2'} ${ALIGN[textSide]}`}>
      {slide.sponsored ? <span className="text-xs">{t('sponsored')}</span> : null}
      {filled(slide.label) === null ? null : (
        <span dir="auto" className="max-w-full text-xs font-semibold break-words">
          {filled(slide.label)}
        </span>
      )}
      <p
        dir="auto"
        className={`m-0 line-clamp-3 max-w-full font-semibold break-words ${
          phone ? 'text-lg' : device === 'tablet' ? 'text-xl' : 'text-2xl'
        } ${headline === null ? 'opacity-70' : ''}`}
      >
        {headline ?? t('headline')}
      </p>
      {filled(slide.text) === null ? null : (
        <p dir="auto" className="m-0 line-clamp-2 max-w-full text-sm break-words">
          {filled(slide.text)}
        </p>
      )}
      {filled(slide.buttonLabel) === null || slide.target === null ? null : (
        <span
          dir="auto"
          className="mt-1 inline-flex min-h-9 max-w-full items-center rounded-md border border-current px-3 text-sm font-medium break-words"
        >
          {filled(slide.buttonLabel)}
        </span>
      )}
    </div>
  );

  if (style === 'over') {
    return (
      <div className={`${frame} bg-showcase-admin text-on-showcase`}>
        {image('absolute inset-0 size-full object-cover')}
        <span aria-hidden="true" className={`absolute inset-0 ${SHADE[textSide]}`} />
        <div
          className={`absolute inset-0 flex items-center ${phone ? 'p-4' : 'px-8 py-4'} ${PLACE[textSide]}`}
        >
          <div className={phone ? 'max-w-4/5' : 'max-w-1/2'}>{words}</div>
        </div>
      </div>
    );
  }

  const pictureBox = (
    <span className={`relative min-w-0 overflow-hidden ${phone ? 'h-1/2 w-full' : 'h-full w-1/2'}`}>
      {image('absolute inset-0 size-full object-cover')}
    </span>
  );
  const centred = textSide === 'center';
  return (
    <div
      className={`${frame} flex ${BACKGROUND[slide.background]} ${
        phone ? 'flex-col' : textSide === 'end' ? 'flex-row' : 'flex-row-reverse'
      }`}
    >
      {picture === null ? null : pictureBox}
      <div
        className={`flex min-w-0 flex-1 flex-col justify-center ${phone ? 'p-4' : 'px-8 py-4'} ${
          centred ? 'items-center' : textSide === 'end' ? 'items-end' : 'items-start'
        }`}
      >
        {words}
      </div>
    </div>
  );
}
