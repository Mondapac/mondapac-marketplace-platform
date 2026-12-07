import {
  BLOCKED_TERM_DISGUISE_MIN_LETTERS,
  compileBlockedTerms,
  foldForBlockedTerms,
  holdsBlockedTerm,
} from './blocked-terms';

// Test words stand in for real ones where the real word adds nothing.
const TERMS = ['shit', 'fuck', 'ass', 'bad phrase', 'جنده', 'شرموطة', 'کیر', 'сука'];

describe('foldForBlockedTerms', () => {
  it('lower-cases and folds compatibility forms', () => {
    expect(foldForBlockedTerms('ＳＨＩＴ')).toBe('shit');
  });

  it('turns Arabic letter forms into the Persian ones', () => {
    expect(foldForBlockedTerms('كيك')).toBe('کیک');
    expect(foldForBlockedTerms('مستشفى')).toBe('مستشفی');
    expect(foldForBlockedTerms('شرموطة')).toBe('شرموطه');
  });

  it('drops marks, tatweel, joiners, the soft hyphen and direction marks', () => {
    expect(foldForBlockedTerms('جَنـده')).toBe('جنده');
    expect(foldForBlockedTerms('ج\u200cن\u200dده')).toBe('جنده');
    expect(foldForBlockedTerms('sh\u00adit\u200f')).toBe('shit');
  });

  it('makes Persian and Arabic digits ASCII', () => {
    expect(foldForBlockedTerms('۱۲۳ ٤٥٦')).toBe('123 456');
  });

  it('makes Cyrillic and Greek look-alikes Latin', () => {
    expect(foldForBlockedTerms('ѕhіt')).toBe('shit');
    expect(foldForBlockedTerms('Αss')).toBe('ass');
  });

  it('collapses runs of white space', () => {
    expect(foldForBlockedTerms('a \n\t b')).toBe('a b');
  });
});

describe('holdsBlockedTerm', () => {
  it('matches whole words and phrases only, ignoring case', () => {
    expect(holdsBlockedTerm('What SHIT is this', TERMS)).toBe(true);
    expect(holdsBlockedTerm('a Bad \n  Phrase here', TERMS)).toBe(true);
    expect(holdsBlockedTerm('shit!', TERMS)).toBe(true);
    expect(holdsBlockedTerm('(shit)', TERMS)).toBe(true);
  });

  it('does not refuse words that only hold a term (false positives)', () => {
    expect(holdsBlockedTerm('shitake mushrooms', TERMS)).toBe(false);
    expect(holdsBlockedTerm('shiitake mushrooms', TERMS)).toBe(false);
    expect(holdsBlockedTerm('Scunthorpe classic', ['cunt'])).toBe(false);
    expect(holdsBlockedTerm('a classic class assessment', TERMS)).toBe(false);
    expect(holdsBlockedTerm('خانم کیرانه', TERMS)).toBe(false); // a family name
    expect(holdsBlockedTerm('a bad phrasebook', TERMS)).toBe(false);
  });

  it('unifies Persian and Arabic letter variants, marks and joiners', () => {
    expect(holdsBlockedTerm('شرموطه', TERMS)).toBe(true);
    expect(holdsBlockedTerm('جَنده', TERMS)).toBe(true);
    expect(holdsBlockedTerm('ج\u200cنده', TERMS)).toBe(true);
  });

  it('finds an Arabic-keyboard spelling of a Persian term and the other way round', () => {
    expect(holdsBlockedTerm('این كير است', TERMS)).toBe(true);
    expect(holdsBlockedTerm('این کیر است', ['كير'])).toBe(true);
  });

  it('tries every language on every text', () => {
    expect(holdsBlockedTerm('این غذا shit بود', TERMS)).toBe(true);
    expect(holdsBlockedTerm('great food сука', TERMS)).toBe(true);
    expect(holdsBlockedTerm('great food cyka', TERMS)).toBe(true); // Cyrillic term, Latin text
  });

  it('catches look-alike letters', () => {
    expect(holdsBlockedTerm('ѕhіt', TERMS)).toBe(true);
  });

  it('catches the disguises inside a word of four letters or more', () => {
    expect(holdsBlockedTerm('f*ck this', TERMS)).toBe(true);
    expect(holdsBlockedTerm('f**k this', TERMS)).toBe(true);
    expect(holdsBlockedTerm('f.u.c.k this', TERMS)).toBe(true);
    expect(holdsBlockedTerm('f-u-c-k this', TERMS)).toBe(true);
    expect(holdsBlockedTerm('sh1t', TERMS)).toBe(true);
    expect(holdsBlockedTerm('$hit', TERMS)).toBe(true);
    expect(holdsBlockedTerm('5h1t', TERMS)).toBe(false); // 5 is not a stand-in
    expect(holdsBlockedTerm('b@d phr@se', TERMS)).toBe(false); // bad has three letters
    expect(holdsBlockedTerm('bad phr@se', TERMS)).toBe(true);
    expect(holdsBlockedTerm('ج.ن.د.ه', TERMS)).toBe(true);
  });

  it('keeps words shorter than four letters to the written form', () => {
    expect(BLOCKED_TERM_DISGUISE_MIN_LETTERS).toBe(4);
    expect(holdsBlockedTerm('@ss', TERMS)).toBe(false);
    expect(holdsBlockedTerm('a*s', TERMS)).toBe(false);
    expect(holdsBlockedTerm('a.s.s', TERMS)).toBe(false);
    expect(holdsBlockedTerm('ass', TERMS)).toBe(true);
  });

  it('never lets a star stand for the first or the last letter', () => {
    expect(holdsBlockedTerm('*uck', TERMS)).toBe(false);
    expect(holdsBlockedTerm('fuc*', TERMS)).toBe(false);
    expect(holdsBlockedTerm('****', TERMS)).toBe(false);
  });

  it('treats markup or a stray character around a word as an edge', () => {
    expect(holdsBlockedTerm('*fuck*', TERMS)).toBe(true);
    expect(holdsBlockedTerm('**fuck**', TERMS)).toBe(true);
    expect(holdsBlockedTerm('@fuck', TERMS)).toBe(true);
    expect(holdsBlockedTerm('$shit$', TERMS)).toBe(true);
    expect(holdsBlockedTerm('_ass_', TERMS)).toBe(true);
  });

  it('a disguised word must still stand alone', () => {
    expect(holdsBlockedTerm('sh1take', TERMS)).toBe(false);
    expect(holdsBlockedTerm('x$hit', TERMS)).toBe(false);
    expect(holdsBlockedTerm('1shit', TERMS)).toBe(false);
  });

  it('treats regular-expression characters in a term as text', () => {
    expect(holdsBlockedTerm('a+b', ['a+b'])).toBe(true);
    expect(holdsBlockedTerm('aab', ['a+b'])).toBe(false);
    expect(holdsBlockedTerm('x (y) z', ['(y)'])).toBe(true);
    expect(holdsBlockedTerm('x y z', ['(y)'])).toBe(false);
  });

  it('an empty list, a blank term or an empty text refuses nothing', () => {
    expect(holdsBlockedTerm('shit', [])).toBe(false);
    expect(holdsBlockedTerm('shit', ['', '  ', '\u200c'])).toBe(false);
    expect(holdsBlockedTerm('', TERMS)).toBe(false);
  });

  it('gives the same answer for a new array with the same words', () => {
    expect(holdsBlockedTerm('shit', [...TERMS])).toBe(true);
    expect(holdsBlockedTerm('clean', [...TERMS])).toBe(false);
  });

  it('never answers from another list kept before, many lists in a row', () => {
    for (let index = 0; index < 40; index += 1) {
      const list = [`word${index}`, 'shared phrase'];
      expect(holdsBlockedTerm(`a word${index}`, [...list])).toBe(true);
      expect(holdsBlockedTerm(`a word${index + 1}`, [...list])).toBe(false);
      expect(holdsBlockedTerm('a shared phrase', [...list])).toBe(true);
    }
    // A list that only reorders the words is another list, with the same answers.
    expect(holdsBlockedTerm('shit', [...TERMS].reverse())).toBe(true);
  });

  it('stays fast on long runs of disguise characters', () => {
    const long = Array.from({ length: 40 }, (_, index) => `wordnumber${index}`);
    const text = `w${'*'.repeat(5_000)}${'.'.repeat(5_000)}${'-*'.repeat(5_000)}`;
    const started = Date.now();
    expect(holdsBlockedTerm(text, long)).toBe(false);
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});

describe('compileBlockedTerms', () => {
  it('names the positions of the terms a text holds', () => {
    const matcher = compileBlockedTerms(TERMS);
    expect(matcher.hits('shit and a bad phrase, also جنده')).toEqual([0, 3, 4]);
    expect(matcher.hits('clean text')).toEqual([]);
    expect(matcher.hits('')).toEqual([]);
  });

  it('names every spelling of a word that is listed twice', () => {
    expect(compileBlockedTerms(['كير', 'کیر']).hits('کیر')).toEqual([0, 1]);
  });

  it('holds agrees with hits', () => {
    const matcher = compileBlockedTerms(TERMS);
    for (const text of ['f*ck', 'shitake', 'سلام', 'ass!']) {
      expect(matcher.holds(text)).toBe(matcher.hits(text).length > 0);
    }
  });
});
