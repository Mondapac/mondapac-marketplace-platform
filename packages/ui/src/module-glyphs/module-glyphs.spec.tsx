// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import registry from '../storefront-modules/registry.json';
import { MODULE_GLYPH_KEYS, ModuleGlyph } from './module-glyphs.tsx';

afterEach(cleanup);

describe('module glyphs', () => {
  it('has one glyph for every module type of the registry, and no other', () => {
    expect([...MODULE_GLYPH_KEYS].sort()).toEqual(Object.keys(registry.modules).sort());
  });

  it('draws each type differently, hidden from screen readers', () => {
    const drawn = MODULE_GLYPH_KEYS.map((key) => {
      const { container, unmount } = render(<ModuleGlyph module={key} />);
      expect(container.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
      const shapes = container.querySelector('svg')!.innerHTML;
      unmount();
      return shapes;
    });
    expect(new Set(drawn).size).toBe(MODULE_GLYPH_KEYS.length);
  });

  it('still draws something for a type it does not know', () => {
    const { container } = render(<ModuleGlyph module="mystery" />);
    expect(container.querySelector('svg rect')).not.toBeNull();
  });
});
