import { parseFieldProvenance } from './field-provenance';

describe('parseFieldProvenance', () => {
  it('reads the stored shape', () => {
    expect(
      parseFieldProvenance({ 'description.en': 'ai-edited', 'description.fa': 'typed' }),
    ).toEqual({ 'description.en': 'ai-edited', 'description.fa': 'typed' });
  });

  it.each([
    ['null', null],
    ['an array', ['typed']],
    ['an empty object', {}],
    ['an unknown label', { 'description.en': 'ai' }],
    ['an unknown field', { 'name.en': 'typed' }],
  ])('is null for %s', (_name, value) => {
    expect(parseFieldProvenance(value)).toBeNull();
  });
});
