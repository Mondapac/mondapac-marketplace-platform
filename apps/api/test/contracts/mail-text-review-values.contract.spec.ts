import { reviewValues } from '../../src/modules/notifications/application/mail-text-publish-flow';
import { isChangeValues } from '../../src/modules/system-requests/domain/request';
import { MAX_PART_LENGTH } from '../../src/platform/mail/texts/edited-text';

// System requests refuses values it cannot keep with a throw, also in a Market that reviews nothing. So a
// publish of any text that passes the checks must hand over values that it takes (email texts plan PR 1.1).
describe('the values of the review of an email text', () => {
  const row = { mailId: 'notifications.order-shipped', stateId: null, revision: 3 };
  const changed = (length: number, parts: number) =>
    Array.from({ length: parts }, (_, n) => ({
      part: `part-${n}`,
      before: null,
      after: '\u{1f389}'.repeat(length),
    }));

  it.each([
    [1, 1],
    [500, 1],
    [501, 1],
    [MAX_PART_LENGTH, 3],
    [MAX_PART_LENGTH, 30],
  ])('are taken for words of %i signs in %i parts', (length, parts) => {
    const { before, after } = reviewValues(row, changed(length, parts), null, 'meaning-changed');
    expect([isChangeValues(before), isChangeValues(after)]).toEqual([true, true]);
    // Every changed part is named, however little of its words fits.
    expect(Object.keys((after as { texts: object }).texts)).toHaveLength(parts);
  });

  it('show long words in pieces, none left out', () => {
    const { texts } = reviewValues(row, changed(MAX_PART_LENGTH, 1), null, 'small-fix').after as {
      texts: Record<string, readonly string[]>;
    };
    expect(texts['part-0']!.join('')).toBe('\u{1f389}'.repeat(MAX_PART_LENGTH));
  });
});
