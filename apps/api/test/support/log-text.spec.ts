import { loggedText, logsContain } from './log-text';

describe('log leak check helpers', () => {
  it('ignores the logger-owned changing fields', () => {
    // The code 611119 sits inside the millisecond time, as on the failing CI run.
    const text = loggedText([
      { msg: 'x', time: 1797040611119, correlationId: 'a-611119-b', pid: 611119 },
    ]);
    expect(text).not.toContain('611119');
    expect(logsContain(text, '611119')).toBe(false);
  });

  it('finds a one-time code only as a whole number', () => {
    expect(logsContain('{"expiresAt":1797040611119}', '611119')).toBe(false);
    expect(logsContain('{"code":"611119"}', '611119')).toBe(true);
    expect(logsContain('{"n":611119}', '611119')).toBe(true);
  });

  it('keeps a plain substring check for non-numeric secrets', () => {
    expect(logsContain('{"a":"my-secret-value"}', 'secret')).toBe(true);
    expect(logsContain('{"a":"ok"}', 'secret')).toBe(false);
  });
});
