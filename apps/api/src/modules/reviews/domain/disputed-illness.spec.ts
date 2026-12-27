import { ILLNESS_DISPUTED, mentionsIllness, wasLetStandAfterDispute } from './disputed-illness';

const TERMS = ['food poisoning', 'made me sick', 'مسموم'];
const text = (body: string | null, title: string | null = null) => ({ title, body });

describe('mentionsIllness', () => {
  it.each([
    [text('It made me sick.'), true],
    [text('We got FOOD POISONING from it'), true],
    [text(null, 'Food poisoning'), true],
    [text('با این غذا مسموم شدم'), true],
    [text('Arrived late and cold'), false],
    [text(null), false],
  ])('%j: %s', (value, expected) => {
    expect(mentionsIllness(value, TERMS)).toBe(expected);
  });

  it('hides nothing in a Market without words', () => {
    expect(mentionsIllness(text('It made me sick.'), [])).toBe(false);
  });
});

describe('wasLetStandAfterDispute', () => {
  const entry = (action: string, byModerator = false, reasonCode = 'x') => ({
    action,
    reasonCode,
    byModerator,
  });
  const posted = entry('publish');
  const dispute = entry('hold', false, ILLNESS_DISPUTED);
  const released = entry('publish', true);
  const edit = entry('author-edit');
  it.each([
    ['nothing happened', [posted], false],
    ['a moderator published it without a dispute', [entry('auto-hold'), released], false],
    ['the dispute still waits', [posted, dispute], false],
    ['a person let it stand', [posted, dispute, released], true],
    [
      'a person let the text stand that was edited meanwhile',
      [posted, dispute, edit, released],
      true,
    ],
    ['the author changed it since', [posted, dispute, released, edit], false],
    [
      'it was hidden and restored',
      [posted, dispute, entry('hide', true), entry('restore', true)],
      true,
    ],
    ['a new review took its place', [posted, dispute, released, posted], false],
    ['it was disputed again after an edit', [posted, dispute, released, edit, dispute], false],
  ])('%s: %#', (_name, history, expected) => {
    expect(wasLetStandAfterDispute(history)).toBe(expected);
  });
});
