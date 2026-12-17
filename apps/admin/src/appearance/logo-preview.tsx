import { previewUrl, type LogoPicture, type LogoSlot } from './types.ts';

function Tile({ label, children }: { readonly label: string; readonly children: React.ReactNode }) {
  return (
    <figure className="m-0 flex min-w-0 flex-col gap-2">
      <figcaption className="text-sm font-medium text-fg-muted">{label}</figcaption>
      <div className="flex min-h-16 items-center rounded-md border border-line bg-surface px-4 py-3 text-fg">
        {children}
      </div>
    </figure>
  );
}

function Pic({
  slot,
  picture,
  height,
}: {
  readonly slot: LogoSlot;
  readonly picture: LogoPicture;
  readonly height: number;
}) {
  return <img src={previewUrl(slot, picture.imageId)} alt="" style={{ height }} />;
}

/**
 * How the buyer site will show the logo: header on a wide screen, header on a phone and footer,
 * all on white as the storefront is. With no picture for a place, the buyer site shows its
 * built-in leaf icon and the store name, and so does this preview.
 */
export function LogoPreview({
  main,
  mark,
  footer,
  mainLabel,
  phoneLabel,
  footerLabel,
  emptyLabel,
}: {
  readonly main: LogoPicture | null;
  readonly mark: LogoPicture | null;
  /** Null when the footer has no logo of its own (it then shows the main one). */
  readonly footer: LogoPicture | null;
  readonly mainLabel: string;
  readonly phoneLabel: string;
  readonly footerLabel: string;
  readonly emptyLabel: string;
}) {
  const empty = <span className="text-sm text-fg-muted">{emptyLabel}</span>;
  return (
    <div className="grid gap-4 md:grid-cols-3">
      <Tile label={mainLabel}>
        {main === null ? empty : <Pic slot="main" picture={main} height={40} />}
      </Tile>
      <Tile label={phoneLabel}>
        {mark !== null ? (
          <Pic slot="mark" picture={mark} height={32} />
        ) : main !== null ? (
          <Pic slot="main" picture={main} height={32} />
        ) : (
          empty
        )}
      </Tile>
      <Tile label={footerLabel}>
        {footer !== null ? (
          <Pic slot="footer" picture={footer} height={40} />
        ) : main !== null ? (
          <Pic slot="main" picture={main} height={40} />
        ) : (
          empty
        )}
      </Tile>
    </div>
  );
}
