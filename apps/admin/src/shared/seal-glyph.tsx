import type { CSSProperties } from 'react';
import { sealArt } from '@mondapac/ui/seal-art';

/**
 * The seal a buyer sees for a badge artwork key, drawn from the same code as the storefront
 * (packages/ui seal-art). The seal reads two colours; here they are the panel's accent tokens.
 */
export function SealGlyph({
  artworkKey,
  small = false,
}: {
  readonly artworkKey: string;
  /** Icon size, for a grid of small icons; otherwise the size is the caller's. */
  readonly small?: boolean;
}) {
  return (
    <span
      className={`inline-flex ${small ? '[&_svg]:h-6 [&_svg]:w-auto' : ''}`}
      style={
        {
          '--sf-certified': 'var(--color-accent)',
          '--sf-white': 'var(--color-on-accent)',
        } as CSSProperties
      }
    >
      {sealArt(artworkKey)}
    </span>
  );
}
