import {
  codeCapLevelAt,
  isEmailCodeSource,
  popupHourlyCap,
  type EmailCodePolicy,
} from './email-sign-in-code';

const policy = (hourlyCap: number, popupSharePercent: number): EmailCodePolicy => ({
  challenge: { maxAttempts: 5, lifetimeSeconds: 300 },
  resendSeconds: 45,
  signUpWindowMinutes: 30,
  failedThrottle: { limit: 10, windowMinutes: 1440, blockMinutes: 1440 },
  hourlyCap,
  popupSharePercent,
});

describe('the hourly cap of mailed codes', () => {
  it('gives the popup its share in whole codes, rounded down', () => {
    expect(popupHourlyCap(policy(500, 40))).toBe(200);
    expect(popupHourlyCap(policy(3, 40))).toBe(1);
    expect(popupHourlyCap(policy(1, 40))).toBe(0);
  });

  it.each([
    [500, { half: 250, most: 400, reached: 501 }],
    [5, { half: 3, most: 4, reached: 6 }],
  ])('names each level of a cap of %i at one number only', (limit, at) => {
    const levels = Array.from({ length: limit + 5 }, (_, i) => codeCapLevelAt(i + 1, limit));
    expect(levels.indexOf('half') + 1).toBe(at.half);
    expect(levels.indexOf('most') + 1).toBe(at.most);
    expect(levels.indexOf('reached') + 1).toBe(at.reached);
    expect(levels.filter((level) => level !== null)).toHaveLength(3);
  });

  it('knows the sources of a request and nothing else', () => {
    expect(['popup', 'cart', 'checkout', 'follow', 'other'].every(isEmailCodeSource)).toBe(true);
    for (const value of ['Popup', '', 'toString', null, 1]) {
      expect(isEmailCodeSource(value)).toBe(false);
    }
  });
});
