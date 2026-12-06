import { translatorNote } from './notes';

describe('translatorNote', () => {
  it('lists the plain placeholders', () => {
    expect(translatorNote('Hello {name}, your order {reference} is ready')).toBe(
      'Keep as is: {name}, {reference}',
    );
  });

  it('gives no note to a text without placeholders, tags or plurals', () => {
    expect(translatorNote('Browse products')).toBe('');
  });

  it('asks for every plural form and keeps only the real argument names', () => {
    expect(translatorNote('{count, plural, one {# item} other {# items}}')).toBe(
      'Plural: give every form of your language · Keep as is: {count}',
    );
  });

  it('never takes a word inside a branch for a placeholder (nested plural and select)', () => {
    const english =
      '{count, plural, =0 {{You} have none} one {{kind, select, gift {A gift for you} other {One item}}} other {# {Each} items}}';
    const note = translatorNote(english);
    expect(note).toContain('Plural: give every form of your language');
    expect(note).toContain('Select {kind}: keep the words gift, other');
    // Only the arguments of the message: {You} and {Each} are placeholders here (they are written
    // as arguments), so they are listed; the words "A gift for you" and "One item" are not.
    expect(note).toContain('Keep as is: {Each}, {You}, {count}, {kind}');
    expect(note).not.toContain('gift for');
  });

  it('does not list words that are only text inside branches', () => {
    const note = translatorNote(
      '{n, plural, one {You have # message} other {You have # messages}}',
    );
    expect(note).toBe('Plural: give every form of your language · Keep as is: {n}');
  });

  it('lists each tag once', () => {
    expect(translatorNote('Agree to <terms>the terms</terms> and <privacy>privacy</privacy>')).toBe(
      'Keep tags: <terms>…</terms>, <privacy>…</privacy>',
    );
  });

  it('gives no note to a message that does not parse', () => {
    expect(translatorNote('Broken {name')).toBe('');
  });
});
