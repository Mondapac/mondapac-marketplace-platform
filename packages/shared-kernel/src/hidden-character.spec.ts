import { hasHiddenCharacter, withoutJoiners } from './hidden-character';

describe('hasHiddenCharacter', () => {
  it.each(['Exports', 'کش\u200Cبک', 'क\u094D\u200Dष', '👩\u200D🍳 ❤\uFE0F', '', '  '])(
    'takes %j',
    (text) => expect(hasHiddenCharacter(text)).toBe(false),
  );

  it.each([
    'a\nb',
    'a\u0000b',
    'a\u202Eb',
    'a\u2068b',
    'a\u200Bb',
    'کش\u200C\u202Eبک',
    '\ud83d\u200D\ude00',
    '\u200C',
    ' \u200D ',
  ])('refuses %j', (text) => expect(hasHiddenCharacter(text)).toBe(true));
});

it('leaves the joiners out of a text', () => {
  expect(withoutJoiners('کش\u200Cبک و\u200Dیژه')).toBe('کشبک ویژه');
});
