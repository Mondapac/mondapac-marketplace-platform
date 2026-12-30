import { Logger } from '@nestjs/common';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { FixedTextFlags } from '../../languages';
import { LanguagesStartingNameFlags } from './languages-starting-name-flags';

type Answer = Awaited<ReturnType<FixedTextFlags['flag']>>;

describe.each(['AU', 'ZZ'] as const)('LanguagesStartingNameFlags (%s)', (code) => {
  const context = testCallContext(testMarketContext(code, 'default'), 'system');

  beforeEach(() => jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  const flagsWith = (...answers: (Answer | Error)[]) => {
    const calls: unknown[] = [];
    const flags = new LanguagesStartingNameFlags({
      flag: (_context, language, refs) => {
        calls.push([language, refs]);
        const answer = answers[Math.min(calls.length, answers.length) - 1]!;
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      },
    });
    return { flags, calls };
  };

  it('flags the names once', async () => {
    const { flags, calls } = flagsWith({ ok: true, flagged: 1, unknown: [] });
    await flags.flag(context, 'fa', ['category:fish']);
    expect(calls).toEqual([['fa', ['category:fish']]]);
  });

  it('tries again when something changed at the same moment, three times at most', async () => {
    const once = flagsWith(
      { ok: false, code: 'languages.conflict' },
      { ok: true, flagged: 1, unknown: [] },
    );
    await once.flags.flag(context, 'fa', ['category:fish']);
    expect(once.calls).toHaveLength(2);
    const always = flagsWith({ ok: false, code: 'languages.conflict' });
    await always.flags.flag(context, 'fa', ['category:fish']);
    expect(always.calls).toHaveLength(3);
  });

  it('leaves the names as they are when the flags cannot be set', async () => {
    const refused = flagsWith({ ok: false, code: 'languages.not-found' });
    await expect(refused.flags.flag(context, 'fa', ['category:fish'])).resolves.toBeUndefined();
    expect(refused.calls).toHaveLength(1);
    const broken = flagsWith(new Error('database'));
    await expect(broken.flags.flag(context, 'fa', ['category:fish'])).resolves.toBeUndefined();
  });
});
