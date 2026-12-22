import { describe, expect, it } from 'vitest';
import { headerSearchKey } from '../src/search/header-search-key.ts';

describe('headerSearchKey', () => {
  it('changes with the page, so words typed on one page do not follow to Home', () => {
    expect(headerSearchKey('/p/p1', '')).not.toBe(headerSearchKey('/', ''));
    expect(headerSearchKey('/search', 'mea')).not.toBe(headerSearchKey('/', ''));
  });
  it('changes with the searched words on the results page', () => {
    expect(headerSearchKey('/search', 'mea')).not.toBe(headerSearchKey('/search', 'meat'));
  });
  it('stays the same on one page with the same words', () => {
    expect(headerSearchKey('/', '')).toBe(headerSearchKey('/', ''));
  });
});
