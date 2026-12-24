import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ADMIN_KPI_SECTIONS, parseSectionsQuery } from './admin-kpi-sections';

describe('the sections query of the admin KPIs', () => {
  it('asks for everything when left out', () => {
    expect(parseSectionsQuery(undefined)).toEqual({ ok: true, value: null });
  });

  it('reads one name, or every name of the set', () => {
    expect(parseSectionsQuery('finance')).toEqual({ ok: true, value: new Set(['finance']) });
    expect(parseSectionsQuery(ADMIN_KPI_SECTIONS.join(','))).toEqual({
      ok: true,
      value: new Set(ADMIN_KPI_SECTIONS),
    });
  });

  it.each([
    ['an empty list', '', 'required'],
    ['an empty name', 'finance,,operations', 'required'],
    ['a trailing comma', 'finance,', 'required'],
    ['an unknown name', 'finance,profit', 'enum'],
    ['a name with a space', 'finance, operations', 'enum'],
    ['another case', 'Finance', 'enum'],
    ['the field name of the answer', 'ordersByStatus', 'enum'],
    ['the health group', 'health', 'enum'],
    ['a name every object has', 'constructor', 'enum'],
    ['a repeated name', 'finance,operations,finance', 'duplicate'],
    ['the parameter given twice', ['finance', 'operations'], 'format'],
    ['a nested parameter', { a: 'finance' }, 'format'],
  ])('refuses %s', (_case, value, code) => {
    expect(parseSectionsQuery(value)).toEqual({ ok: false, error: { path: 'sections', code } });
  });

  it('has the same names in the admin panel, which cannot import them', () => {
    const file = path.join(__dirname, '../../../../../admin/src/dashboard/kpi-types.ts');
    const union = /export type KpiSectionName =([^;]+);/.exec(readFileSync(file, 'utf8'))?.[1];
    const names = [...(union ?? '').matchAll(/'([^']+)'/g)].map((match) => match[1]);
    expect(names).toEqual(ADMIN_KPI_SECTIONS);
  });
});
