import { Temporal } from '@mondapac/shared-kernel';
import {
  confirmedBefore,
  isAreaWaitingConsentVersion,
  mailboxOf,
  MAIL_ATTEMPTS_MAX,
  nextMailTry,
  parseWaitingEmail,
  unconfirmedBefore,
  type WaitingEmail,
} from './area-waiting';

const NOW = Temporal.Instant.from('2028-02-29T10:00:00Z');

describe('the rules of the waiting list', () => {
  it.each([
    ['  Amina.Rahman+shop@Example.COM ', 'amina.rahman+shop@example.com'],
    ["o'neil@xn--bcher-kva.example", "o'neil@xn--bcher-kva.example"],
  ])('takes %j as %s', (typed, email) => {
    expect(parseWaitingEmail(typed)).toEqual({ ok: true, value: email });
  });

  it.each([
    [undefined, 'required'],
    ['', 'required'],
    ['   ', 'required'],
    [['a@example.com'], 'format'],
    ['amina', 'format'],
    ['amina@example', 'format'],
    ['a@b@example.com', 'format'],
    ['.amina@example.com', 'format'],
    ['amina@example.com\r\nBcc: b@example.com', 'format'],
    ['аmina@example.com', 'format'], // A Cyrillic letter.
    ['amina\u200b@example.com', 'format'],
    [`${'a'.repeat(65)}@example.com`, 'format'],
    [`a@${'b'.repeat(300)}.com`, 'format'],
    ['a'.repeat(100_000), 'format'],
  ])('refuses %j', (typed, error) => {
    expect(parseWaitingEmail(typed)).toEqual({ ok: false, error });
  });

  it.each([
    ['amina+shop@example.com', 'amina@example.com'],
    ['amina+a+b@example.com', 'amina@example.com'],
    ['+a@example.com', '+a@example.com'],
    ['amina@example.com', 'amina@example.com'],
  ])('counts %s as the mailbox %s', (email, mailbox) => {
    expect(mailboxOf(email as WaitingEmail)).toBe(mailbox);
  });

  it('knows only the texts that were shown', () => {
    expect(isAreaWaitingConsentVersion('area-waiting-1')).toBe(true);
    for (const other of ['area-waiting-0', '', null, undefined, 1])
      expect(isAreaWaitingConsentVersion(other)).toBe(false);
  });

  it('counts 48 hours and calendar months', () => {
    expect(unconfirmedBefore(NOW).toString()).toBe('2028-02-27T10:00:00Z');
    expect(confirmedBefore(NOW, 12).toString()).toBe('2027-02-28T10:00:00Z');
    expect(confirmedBefore(NOW, 1).toString()).toBe('2028-01-29T10:00:00Z');
  });

  it('waits longer after each failed mail, about four days in all', () => {
    const waits = Array.from({ length: MAIL_ATTEMPTS_MAX }, (_, i) =>
      NOW.until(nextMailTry(NOW, i + 1)).total({ unit: 'hours' }),
    );
    expect(waits).toEqual([0.25, 1, 6, 24, 72, 72]);
  });
});
