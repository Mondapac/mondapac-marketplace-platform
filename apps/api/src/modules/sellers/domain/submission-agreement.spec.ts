import { DETAILS_STATEMENT } from './submission-agreement';

describe('the details statement', () => {
  it('keeps its words with its version: new words need a new number', () => {
    expect(DETAILS_STATEMENT).toEqual({ versionNo: 1, text: 'These details are true.' });
  });
});
