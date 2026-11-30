import { describe, expect, it } from 'vitest';
import { isOrderReference, isUuid, routeSearch, toId } from './search-route.ts';

const ID = '0190A000-0000-7000-8000-000000000001';

describe('routeSearch', () => {
  it('asks for nothing from an empty box', () => {
    expect(routeSearch('')).toEqual({ kind: 'none' });
    expect(routeSearch('   ')).toEqual({ kind: 'none' });
  });

  it('sends a UUID as q, in any case and with spaces around it trimmed', () => {
    expect(routeSearch(`  ${ID} `)).toEqual({ kind: 'q', value: ID.toLowerCase() });
    expect(routeSearch(ID.toLowerCase())).toEqual({ kind: 'q', value: ID.toLowerCase() });
    expect(isUuid(ID)).toBe(true);
    expect(isUuid('0190a000')).toBe(false);
  });

  it('sends a UUID v7 as q and a v4 UUID as search (the API knows v7 ids only)', () => {
    const v4 = '3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b';
    expect(isUuid(v4)).toBe(false);
    expect(routeSearch(v4)).toEqual({ kind: 'search', value: v4 });
    expect(routeSearch(ID.toLowerCase())).toEqual({ kind: 'q', value: ID.toLowerCase() });
    expect(toId(ID)).toBe(ID.toLowerCase());
    expect(toId(v4)).toBeNull();
  });

  it('sends a name of 2 characters or more as search', () => {
    expect(routeSearch('Al')).toEqual({ kind: 'search', value: 'Al' });
    expect(routeSearch(' Cedar Lane ')).toEqual({ kind: 'search', value: 'Cedar Lane' });
  });

  it('asks for nothing from one character, and says so', () => {
    expect(routeSearch('A')).toEqual({ kind: 'too-short' });
  });

  it('keeps to 80 characters', () => {
    const route = routeSearch('x'.repeat(120));
    expect(route.kind === 'search' && route.value.length).toBe(80);
  });

  it('sends exact text as q as typed, trimmed, spaces inside kept, from one character', () => {
    expect(routeSearch('  AB 12  34 ', { exact: true })).toEqual({ kind: 'q', value: 'AB 12  34' });
    expect(routeSearch('7', { exact: true })).toEqual({ kind: 'q', value: '7' });
    expect(routeSearch('', { exact: true })).toEqual({ kind: 'none' });
  });

  it('sends text with an exact prefix as q (Refunds: re_)', () => {
    const options = { exactPrefixes: ['re_'] };
    expect(routeSearch('re_3Abc', options)).toEqual({ kind: 'q', value: 're_3Abc' });
    expect(routeSearch('rex', options)).toEqual({ kind: 'search', value: 'rex' });
  });
});

describe('routeSearch code points', () => {
  it('cuts at 80 code points, never in the middle of an emoji', () => {
    const route = routeSearch(`${'a'.repeat(79)}😀tail`);
    expect(route.kind).toBe('search');
    expect(route.kind === 'search' ? Array.from(route.value).length : 0).toBe(80);
    expect(route.kind === 'search' ? route.value.endsWith('😀') : false).toBe(true);
  });
});

describe('routeSearch order references', () => {
  it.each([
    'MP-7K3D-9QXA',
    'mp-7k3d-9qxa-2',
    'MP 7K3D 9QXA',
    'MP7K3D9QXA',
    '7K3D-9QXA',
    '7k3d-9qxa 2',
  ])('sends %s as q', (text) => {
    expect(routeSearch(text)).toEqual({ kind: 'q', value: text });
    expect(isOrderReference(text)).toBe(true);
  });

  it('keeps a name or a bare 8-character word as a name search', () => {
    expect(routeSearch('Kedron01')).toEqual({ kind: 'search', value: 'Kedron01' });
    expect(isOrderReference('Cedar Lane')).toBe(false);
    expect(isOrderReference('MP-7K3D')).toBe(false);
    expect(routeSearch('Jean-Paul')).toEqual({ kind: 'search', value: 'Jean-Paul' });
    expect(routeSearch('Anna-Lena')).toEqual({ kind: 'search', value: 'Anna-Lena' });
  });

  it('leaves the exact Tracking reference box as typed', () => {
    expect(routeSearch('MP-7K3D-9QXA', { exact: true })).toEqual({
      kind: 'q',
      value: 'MP-7K3D-9QXA',
    });
  });
});
