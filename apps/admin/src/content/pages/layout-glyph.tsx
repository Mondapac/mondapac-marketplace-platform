import { PRESET_SHARES, type Preset } from './layout-types.ts';

/** The columns of a layout as a small picture; the name of the layout is always beside it. */
export function LayoutGlyph({
  preset,
  className,
}: {
  readonly preset: Preset;
  readonly className: string;
}) {
  return (
    <span aria-hidden="true" className={`flex shrink-0 gap-0.5 ${className}`}>
      {PRESET_SHARES[preset].map((share, index) => (
        <span key={index} style={{ flex: share }} className="rounded-[2px] bg-current opacity-75" />
      ))}
    </span>
  );
}
