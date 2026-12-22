import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SealGlyph } from './seal-glyph.tsx';

describe('SealGlyph', () => {
  it('draws the seal and hands it the panel accent tokens', () => {
    const html = renderToStaticMarkup(<SealGlyph artworkKey="halal" />);
    expect(html).toContain('<svg');
    expect(html).toContain('--sf-certified:var(--color-accent)');
    expect(html).toContain('--sf-white:var(--color-on-accent)');
  });
});
