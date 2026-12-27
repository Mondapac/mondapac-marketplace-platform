import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  ILLNESS_DISPUTED,
  mentionsIllness,
  disputeState,
  SAME_TEXT_EDIT,
  TEXT_EDIT,
} from './disputed-illness';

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

describe('disputeState', () => {
  const entry = (action: string, byModerator = false, reasonCode = 'x') => ({
    action,
    reasonCode,
    byModerator,
  });
  const posted = entry('publish');
  const dispute = entry('hold', false, ILLNESS_DISPUTED);
  const released = entry('publish', true);
  const newText = entry('author-edit', false, TEXT_EDIT);
  const newStars = entry('author-edit', false, SAME_TEXT_EDIT);
  const photoRemoved = entry('author-edit', false, 'photo-removed');
  const photoAdded = entry('author-edit', false, 'photo-added');
  const deleted = entry('author-delete');
  it.each([
    ['nothing happened', [posted], 'none'],
    ['a moderator published it without a dispute', [entry('auto-hold'), released], 'none'],
    ['the dispute waits', [posted, dispute], 'waiting'],
    ['the author edits it meanwhile', [posted, dispute, newText], 'waiting'],
    ['the author deletes it meanwhile', [posted, dispute, deleted], 'waiting'],
    ['a person let it stand', [posted, dispute, released], 'let-stand'],
    ['a person let the edited text stand', [posted, dispute, newText, released], 'let-stand'],
    ['the author wrote other words since', [posted, dispute, released, newText], 'none'],
    ['the author changed only the stars', [posted, dispute, released, newStars], 'let-stand'],
    ['the author removed a photo', [posted, dispute, released, photoRemoved], 'let-stand'],
    [
      'the author added a photo, which a person checked',
      [posted, dispute, released, photoAdded, released],
      'let-stand',
    ],
    ['a person hid it', [posted, dispute, entry('hide', true)], 'none'],
    [
      'it was hidden and restored',
      [posted, dispute, entry('hide', true), entry('restore', true)],
      'let-stand',
    ],
    ['a new review took its place', [posted, dispute, released, deleted, posted], 'none'],
    [
      'it was disputed again after an edit',
      [posted, dispute, released, newText, dispute],
      'waiting',
    ],
  ])('%s: %#', (_name, history, expected) => {
    expect(disputeState(history)).toBe(expected);
  });
});

describe("Australia's words", () => {
  const { illnessTerms } = (
    JSON.parse(
      readFileSync(path.join(__dirname, '../../../../../../config/markets/AU.json'), 'utf8'),
    ) as { reviews: { illnessTerms: string[] } }
  ).reviews;
  it.each([
    'It made me sick.',
    'We all got sick after the chicken',
    'Made my kids ill',
    'I was ill after eating this',
    'Food poisoning, avoid',
    'We ended up in hospital',
    'بعد از خوردن مسموم شدیم',
  ])('knows "%s"', (body) => {
    expect(mentionsIllness(text(body), illnessTerms)).toBe(true);
  });
  it.each([
    'Sick of this shop, always late and rude',
    'Sick and tired of missing items',
    'This sauce is sick!',
    'We are getting sick of this shop',
    'Got sick of waiting',
    'Took it to the hospital for mum, arrived stale',
    'Rude driver, cold food, never again',
  ])('leaves "%s" alone', (body) => {
    expect(mentionsIllness(text(body), illnessTerms)).toBe(false);
  });
});
