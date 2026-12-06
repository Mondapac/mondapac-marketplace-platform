import type { RevisionText } from '../../domain/revision-content';
import { fingerprintOf, labelOf, MIN_SENTENCE_CHARS, provenanceOf } from './suggestion-fingerprint';

// Provenance of a frozen description against the texts the AI writer issued (catalog design 13.1
// R6): only hashes are compared, never the text; the label is the server's, never the client's.

const DRAFT =
  'Tilda Sella basmati cooks in fifteen minutes.\n\nLong firm grains that stay separate for biryani. Enjoy.';

const text = (description: string | null): RevisionText => ({
  name: 'Sella basmati',
  shortDescription: null,
  description,
});

describe('suggestion fingerprints', () => {
  it('holds hashes of 32 bytes and never the text', () => {
    const print = fingerprintOf(DRAFT);
    expect(print.whole).toHaveLength(32);
    expect(print.sentences).toHaveLength(2); // "Enjoy." is too short to count
    for (const hash of print.sentences) expect(hash).toHaveLength(32);
    expect(Buffer.from(print.whole).toString('utf8')).not.toContain('basmati');
  });

  it('ignores white space and repeated sentences', () => {
    const a = fingerprintOf(DRAFT);
    const b = fingerprintOf(`  ${DRAFT.replace(/\n\n/gu, '\n')}  `);
    expect(b.whole).toEqual(a.whole);
    const twice = fingerprintOf(`${DRAFT} ${DRAFT}`);
    expect(twice.sentences).toHaveLength(2);
  });

  it(`counts only sentences of ${String(MIN_SENTENCE_CHARS)} characters or more`, () => {
    expect(fingerprintOf('Good rice. Tasty.').sentences).toHaveLength(0);
  });

  it('keeps at most 100 sentence hashes', () => {
    const long = Array.from({ length: 150 }, (_, i) => `This is sentence number ${String(i)}.`);
    expect(fingerprintOf(long.join(' ')).sentences).toHaveLength(100);
  });
});

describe('provenance label', () => {
  const issued = [fingerprintOf(DRAFT)];

  it('is ai-unchanged for the suggestion as it was, white space aside', () => {
    expect(labelOf(DRAFT, issued)).toBe('ai-unchanged');
    expect(labelOf(`${DRAFT}\n`, issued)).toBe('ai-unchanged');
  });

  it('is ai-edited when a sentence of the suggestion is kept', () => {
    const edited = DRAFT.replace('Enjoy.', 'Great with lamb.');
    expect(labelOf(edited, issued)).toBe('ai-edited');
    // The suggestion added below typed text.
    expect(labelOf(`Our family favourite rice.\n\n${DRAFT}`, issued)).toBe('ai-edited');
    // Case of a kept sentence changed.
    expect(labelOf('TILDA SELLA BASMATI COOKS IN FIFTEEN MINUTES.', issued)).toBe('ai-edited');
  });

  it('is typed when no sentence of a suggestion is in it', () => {
    expect(labelOf('Our own rice from the Punjab, packed in Brisbane.', issued)).toBe('typed');
    // A short sentence the suggestion also had does not count.
    expect(labelOf('Enjoy.', issued)).toBe('typed');
  });

  it('is typed with no suggestion', () => {
    expect(labelOf(DRAFT, [])).toBe('typed');
  });
});

describe('provenance of a revision', () => {
  it('is null when the product never had a suggestion', () => {
    expect(provenanceOf({ en: text(DRAFT) }, [])).toBeNull();
  });

  it('labels every filled description by locale', () => {
    expect(
      provenanceOf({ en: text(DRAFT), fa: text('برنج ایرانی خوش‌عطر از شمال.'), ar: text(null) }, [
        fingerprintOf(DRAFT),
      ]),
    ).toEqual({ 'description.en': 'ai-unchanged', 'description.fa': 'typed' });
  });

  it('is null when no description is filled', () => {
    expect(provenanceOf({ en: text('  ') }, [fingerprintOf(DRAFT)])).toBeNull();
  });
});
