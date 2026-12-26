'use client';

import { TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { FocusField } from '../content/sliders/focus-field.tsx';
import { objectPosition } from '../content/sliders/slide-crop.ts';
import { previewUrl, type BrandFocus, type BrandPicture } from './types.ts';

/** Width by height of a stored header picture (cropped to it when uploaded). */
const PICTURE = 4;
/**
 * Width by height of the header on the site, about: 200 px high beside the menu on a computer,
 * 160 px high on a phone (`.br-cover` in apps/web globals.css).
 */
const FRAMES = { computer: 6, phone: 15 / 7 } as const;

/** The part of the picture a frame shows, in percent of the picture (`object-fit: cover`). */
export function frameOf(
  shape: keyof typeof FRAMES,
  focus: BrandFocus,
): {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
} {
  const ratio = FRAMES[shape];
  const width = Math.min(1, ratio / PICTURE);
  const height = Math.min(1, PICTURE / ratio);
  return {
    left: focus.x * (1 - width),
    top: focus.y * (1 - height),
    width: width * 100,
    height: height * 100,
  };
}

/** One number of the point. What is typed counts once it is a whole number from 0 to 100. */
function PercentField({
  name,
  label,
  value,
  readOnly,
  onChange,
}: {
  readonly name: string;
  readonly label: string;
  readonly value: number;
  readonly readOnly: boolean;
  readonly onChange: (value: number) => void;
}) {
  // The text while it is being typed (it may be empty for a moment); null shows the value.
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <TextField
      type="number"
      inputMode="numeric"
      name={name}
      label={label}
      min={0}
      max={100}
      step={1}
      value={typed ?? String(value)}
      readOnly={readOnly}
      onChange={(event) => {
        const text = event.target.value;
        setTyped(text);
        if (/^\d{1,3}$/.test(text) && Number(text) <= 100) onChange(Number(text));
      }}
      onBlur={() => setTyped(null)}
    />
  );
}

/**
 * The point of the header picture that stays in view: a press on the picture, the arrow keys on the
 * ring, or two numbers. The solid frame is the part a computer shows and the dashed one the part a
 * phone shows; under them the top of the brand's page on the site in both sizes.
 */
export function BrandHeaderFocus({
  header,
  logo,
  name,
  focus,
  editable,
  error,
  onChange,
}: {
  readonly header: BrandPicture;
  readonly logo: BrandPicture | null;
  readonly name: string;
  readonly focus: BrandFocus;
  readonly editable: boolean;
  readonly error: string | undefined;
  readonly onChange: (focus: BrandFocus) => void;
}) {
  const t = useTranslations('brands.page.focus');
  const src = previewUrl('header', header.imageId);
  const frame = (shape: keyof typeof FRAMES, className: string) => {
    const { left, top, width, height } = frameOf(shape, focus);
    return (
      <span
        aria-hidden="true"
        data-frame={shape}
        className={`pointer-events-none absolute border-2 border-on-showcase ring-1 ring-scrim ${className}`}
        style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` }}
      />
    );
  };
  const preview = (shape: keyof typeof FRAMES, className: string, cover: string) => (
    <figure className={`m-0 flex min-w-0 flex-col gap-1 ${className}`}>
      <div aria-hidden="true" className="overflow-hidden rounded-md border border-line bg-surface">
        <img
          src={src}
          alt=""
          className={`w-full object-cover ${cover}`}
          style={{ objectPosition: objectPosition(focus) }}
        />
        <div className="flex items-start gap-2 px-3 pb-3">
          {logo === null ? null : (
            <img
              src={previewUrl('logo', logo.imageId)}
              alt=""
              className="relative -mt-4 size-10 shrink-0 rounded-md border border-line bg-surface object-contain p-0.5"
            />
          )}
          <span className="min-w-0 pt-2 text-sm font-semibold wrap-anywhere text-fg">
            <bdi>{name}</bdi>
          </span>
        </div>
      </div>
      <figcaption className="text-sm text-fg-muted">{t(`preview.${shape}`)}</figcaption>
    </figure>
  );
  return (
    <div className="flex flex-col gap-4">
      <FocusField
        src={src}
        focus={focus}
        label={t('label')}
        help={editable ? t('help') : t('frames')}
        widthClass="w-full max-w-xl"
        disabled={!editable}
        onChange={onChange}
      >
        {frame('computer', '')}
        {frame('phone', 'border-dashed')}
      </FocusField>
      <div className="grid max-w-xs grid-cols-2 gap-3">
        <PercentField
          name="focusX"
          label={t('x')}
          value={focus.x}
          readOnly={!editable}
          onChange={(x) => onChange({ ...focus, x })}
        />
        <PercentField
          name="focusY"
          label={t('y')}
          value={focus.y}
          readOnly={!editable}
          onChange={(y) => onChange({ ...focus, y })}
        />
      </div>
      {error === undefined ? null : (
        <p className="m-0 text-sm text-critical-fg" role="alert">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-start gap-4">
        {preview('computer', 'w-full max-w-sm', 'aspect-[6/1]')}
        {preview('phone', 'w-44', 'aspect-[15/7]')}
      </div>
    </div>
  );
}
