import type { ReactNode } from 'react';

// One small picture per storefront module type, shaped like what buyers see, for the module rows
// of the page editor. Keys are the module keys of storefront-modules/registry.json; a spec fails
// when a module has no glyph. 28 px grid, filled, currentColor. Decoration only: the module's
// name is always written beside it.

const bar = (x: number, y: number, width: number, height: number, rx = 1) => (
  <rect key={`${x}-${y}`} x={x} y={y} width={width} height={height} rx={rx} />
);
const dot = (x: number, y: number, r: number) => <circle key={`${x}-${y}`} cx={x} cy={y} r={r} />;

const GLYPHS: Readonly<Record<string, ReactNode>> = {
  banner: (
    <>
      <g opacity=".45">{bar(2, 5, 24, 18, 2)}</g>
      {bar(5, 11, 10, 2.5)}
      {bar(5, 16, 6, 2.5)}
    </>
  ),
  'category-circles': (
    <>
      {[5.5, 14, 22.5].map((x) => dot(x, 11, 3.5))}
      {[3, 11.5, 20].map((x) => bar(x, 18, 5, 2))}
    </>
  ),
  'sellers-near-you': (
    <path d="M14 3a7.5 7.5 0 0 0-7.5 7.5C6.5 16 14 25 14 25s7.5-9 7.5-14.5A7.5 7.5 0 0 0 14 3Zm0 10.3a2.8 2.8 0 1 1 0-5.6 2.8 2.8 0 0 1 0 5.6Z" />
  ),
  'product-shelf': [2, 10.5, 19].flatMap((x) => [
    bar(x, 6, 7, 9, 1.5),
    bar(x, 17, 7, 2),
    bar(x, 20.5, 4, 2),
  ]),
  showcase: (
    <>
      {bar(2, 5, 24, 4)}
      {bar(2, 11, 11, 12, 1.5)}
      {bar(15, 11, 11, 5)}
      {bar(15, 18, 11, 5)}
    </>
  ),
  slider: (
    <>
      <g opacity=".45">{bar(2, 5, 24, 13, 2)}</g>
      {bar(5, 9, 9, 2.5)}
      {bar(9, 21, 6, 2.5)}
      {dot(18, 22.25, 1.25)}
      {dot(21.5, 22.25, 1.25)}
    </>
  ),
  'info-strip': (
    <>
      {dot(5, 14, 2.5)}
      {bar(9, 13, 4, 2)}
      {dot(17.5, 14, 2.5)}
      {bar(21.5, 13, 4, 2)}
    </>
  ),
  'text-block': (
    <>
      {bar(3, 6, 13, 3)}
      {bar(3, 12, 22, 2)}
      {bar(3, 16, 22, 2)}
      {bar(3, 20, 15, 2)}
    </>
  ),
  'image-text': (
    <>
      {bar(2, 6, 11, 16, 1.5)}
      {bar(16, 8, 10, 2.5)}
      {bar(16, 13, 10, 2)}
      {bar(16, 17, 7, 2)}
    </>
  ),
  faq: (
    <>
      {bar(3, 5, 22, 5, 1.5)}
      {bar(3, 12, 22, 5, 1.5)}
      {bar(3, 19, 22, 5, 1.5)}
    </>
  ),
  'brand-header': (
    <>
      {dot(8, 14, 5.5)}
      {bar(16, 10, 10, 2.5)}
      {bar(16, 15, 7, 2)}
    </>
  ),
  'product-spotlight': (
    <>
      {bar(3, 4, 13, 20, 2)}
      {bar(18.5, 8, 7, 2.5)}
      {bar(18.5, 13, 7, 2)}
      {bar(18.5, 17, 5, 3)}
    </>
  ),
  tiles: (
    <>
      {bar(3, 4, 10, 9, 1.5)}
      {bar(15, 4, 10, 9, 1.5)}
      {bar(3, 15, 10, 9, 1.5)}
      {bar(15, 15, 10, 9, 1.5)}
    </>
  ),
  'plan-cards': (
    <>
      {bar(2, 7, 7, 15, 1.5)}
      {bar(10.5, 4, 7, 20, 1.5)}
      {bar(19, 7, 7, 15, 1.5)}
    </>
  ),
  'plan-comparison': (
    <>
      {bar(3, 5, 22, 3.5, 1)}
      {bar(3, 11, 9, 3)}
      {bar(14, 11, 4.5, 3)}
      {bar(20.5, 11, 4.5, 3)}
      {bar(3, 16, 9, 3)}
      {bar(14, 16, 4.5, 3)}
      {bar(20.5, 16, 4.5, 3)}
      {bar(3, 21, 9, 3)}
      {bar(14, 21, 4.5, 3)}
      {bar(20.5, 21, 4.5, 3)}
    </>
  ),
  'my-membership': (
    <>
      {dot(8, 9, 4.5)}
      {bar(15, 6, 10, 2.5)}
      {bar(15, 11, 7, 2)}
      {bar(3, 19, 22, 4, 2)}
    </>
  ),
  'plan-calculator': (
    <>
      {bar(3, 4, 22, 6, 1.5)}
      {dot(7, 15.5, 2.5)}
      {dot(14, 15.5, 2.5)}
      {dot(21, 15.5, 2.5)}
      {dot(7, 22, 2.5)}
      {dot(14, 22, 2.5)}
      {bar(18.5, 19.5, 5, 5, 2.5)}
    </>
  ),
};

/** The module keys that have a glyph. */
export const MODULE_GLYPH_KEYS: readonly string[] = Object.keys(GLYPHS);

/** The glyph of a module type. A type without one (a newer API) gets an empty frame. */
export function ModuleGlyph({ module }: { readonly module: string }) {
  return (
    <span
      aria-hidden="true"
      data-module-glyph={module}
      className="flex size-10 shrink-0 items-center justify-center rounded-md bg-selected text-link max-sm:size-9"
    >
      <svg viewBox="0 0 28 28" className="size-7" fill="currentColor" focusable="false">
        {GLYPHS[module] ?? bar(4, 6, 20, 16, 2)}
      </svg>
    </span>
  );
}
