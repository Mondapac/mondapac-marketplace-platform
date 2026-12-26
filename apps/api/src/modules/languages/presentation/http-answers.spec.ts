import { Logger } from '@nestjs/common';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { refusal } from './http-answers';

describe('the refusal of a two-step code', () => {
  const answer = (error: Parameters<typeof refusal>[0]) =>
    refusal(
      error,
      testCallContext(testMarketContext('AU', 'default'), 'anonymous'),
      new Logger('Spec'),
    ).getResponse();
  const required = { code: 'second-factor.required', actionKey: 'languages.a.b' };

  it('names the subject that the server made, and nothing else of the refusal', () => {
    expect(answer({ ...required, subject: 'mail-translation:ab', text: 'x' })).toEqual({
      statusCode: 403,
      code: 'second-factor.required',
      details: { actionKey: 'languages.a.b', subject: 'mail-translation:ab' },
    });
  });

  it('names the action alone when the code is for no subject', () => {
    expect(answer(required)).toMatchObject({ details: { actionKey: 'languages.a.b' } });
    expect(JSON.stringify(answer(required))).not.toContain('subject');
  });
});
