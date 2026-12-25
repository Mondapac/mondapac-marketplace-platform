// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearPendingCode, keepPendingCode, readPendingCode } from '../src/account/pending-code.ts';

const KEY = 'mp.email-code';
const SENT = { expiresInSeconds: 300, resendAfterSeconds: 45 };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-26T00:00:00Z') });
  window.sessionStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the emailed code this tab waits for', () => {
  it('is read with the wait that is left, until the code ends', () => {
    keepPendingCode('jo@example.com', SENT);
    expect(readPendingCode()).toEqual({ email: 'jo@example.com', resendIn: 45 });
    vi.advanceTimersByTime(30_000);
    expect(readPendingCode()).toEqual({ email: 'jo@example.com', resendIn: 15 });
    vi.advanceTimersByTime(269_999);
    expect(readPendingCode()).toEqual({ email: 'jo@example.com', resendIn: 0 });
    vi.advanceTimersByTime(1);
    expect(readPendingCode()).toBeNull();
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
  });

  it('is kept ten minutes at most, however long the code works', () => {
    keepPendingCode('jo@example.com', { ...SENT, expiresInSeconds: 3600 });
    vi.advanceTimersByTime(10 * 60_000);
    expect(readPendingCode()).toBeNull();
  });

  it('leaves the tab when its time is over, although nothing reads it', () => {
    keepPendingCode('jo@example.com', SENT);
    vi.advanceTimersByTime(299_999);
    expect(window.sessionStorage.getItem(KEY)).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
  });

  it('a newer request keeps its own time', () => {
    keepPendingCode('jo@example.com', SENT);
    vi.advanceTimersByTime(200_000);
    keepPendingCode('sam@example.com', SENT);
    vi.advanceTimersByTime(200_000);
    expect(window.sessionStorage.getItem(KEY)).toContain('sam@example.com');
  });

  it('is gone once cleared', () => {
    keepPendingCode('jo@example.com', SENT);
    clearPendingCode();
    expect(readPendingCode()).toBeNull();
  });

  const at = Date.parse('2026-12-26T00:00:00Z');
  const good = { email: 'jo@example.com', at, until: at + 300_000, resendAt: at };
  it.each([
    ['no JSON', '{'],
    ['no object', '7'],
    ['no email', JSON.stringify({ ...good, email: 1 })],
    ['a huge email', JSON.stringify({ ...good, email: 'x'.repeat(321) })],
    ['a start in the future', JSON.stringify({ ...good, at: at + 1 })],
    ['a longer life than ten minutes', JSON.stringify({ ...good, until: at + 600_001 })],
  ])('drops a damaged value: %s', (_, raw) => {
    window.sessionStorage.setItem(KEY, raw);
    expect(readPendingCode()).toBeNull();
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
  });

  it('does nothing where storage is blocked', () => {
    vi.stubGlobal('sessionStorage', undefined);
    expect(() => keepPendingCode('jo@example.com', SENT)).not.toThrow();
    expect(readPendingCode()).toBeNull();
  });
});
