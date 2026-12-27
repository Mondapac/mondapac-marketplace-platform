import { changeReasonOf } from './change-reason';

describe('changeReasonOf', () => {
  it('tidies the spaces of a reason a reader can see', () => {
    expect(changeReasonOf('  Bank checks\n take   longer ')).toBe('Bank checks take longer');
    expect(changeReasonOf('x'.repeat(300))).toHaveLength(300);
  });

  it.each([
    ['nothing', undefined],
    ['a number', 12],
    ['blank', '            '],
    ['too short', 'too short'],
    ['made longer with characters nobody sees', `short${'\u2800'.repeat(10)}`],
    ['too long', 'x'.repeat(301)],
    ['a direction mark', 'a reason \u202e turned round'],
  ])('refuses %s', (_name, raw) => {
    expect(changeReasonOf(raw)).toBeNull();
  });
});
