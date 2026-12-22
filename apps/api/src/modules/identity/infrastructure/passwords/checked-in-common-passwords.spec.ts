import { comparablePassword } from '../../domain/password-policy';
import { CheckedInCommonPasswords } from './checked-in-common-passwords';
import { COMMON_PASSWORD_BASES, COMMON_PASSWORDS } from './common-passwords.data';
import { isSimplePattern, MIN_BASE_LENGTH, passwordBases, repeatedUnit } from './password-bases';

describe('the checked-in common-password list (identity design 6.5)', () => {
  const list = new CheckedInCommonPasswords();
  const isCommon = (plain: string) => list.isCommon(comparablePassword(plain));

  it('holds only entries the length rule cannot refuse, in the compared form, sorted and unique', () => {
    expect(COMMON_PASSWORDS.length).toBeGreaterThan(9_000);
    for (const entry of COMMON_PASSWORDS) {
      expect([...entry].length).toBeGreaterThanOrEqual(10);
      expect(comparablePassword(entry)).toBe(entry);
    }
    expect([...new Set(COMMON_PASSWORDS)].sort()).toEqual(COMMON_PASSWORDS);
  });

  it("holds no entry with '@' (an e-mail address, not a password; Hassan I1)", () => {
    expect(COMMON_PASSWORDS.filter((entry) => entry.includes('@'))).toEqual([]);
  });

  it('holds bases of the full list that are their own base, sorted and unique', () => {
    const bases = COMMON_PASSWORD_BASES.flatMap((line) => line.split(' '));
    expect(bases.length).toBeGreaterThan(50_000);
    expect([...new Set(bases)].sort()).toEqual(bases);
    for (const base of bases) {
      expect([...base].length).toBeGreaterThanOrEqual(MIN_BASE_LENGTH);
      // The generator derives the bases with the same steps as passwordBases().
      expect(passwordBases(base)).toEqual([base]);
    }
    for (const word of ['password', 'qwerty', 'dragon', 'football', 'iloveyou', 'summer']) {
      expect(bases).toContain(word);
    }
  });

  it('finds a known long common password in any case', () => {
    expect(isCommon('1QAZ2WSX3EDC4RFV')).toBe(true);
    expect(isCommon('123456789qwerty')).toBe(true);
  });

  // Customers may use 10 characters (owner decision 2026-12-22): the short end of the list counts.
  it.each(['1q2w3e4r5t', '1qaz2wsx3edc', 'Password12', 'Password1!', 'Iloveyou12', '1234567890'])(
    'refuses a common password of 10 to 14 characters: %s',
    (plain) => {
      expect(isCommon(plain)).toBe(true);
    },
  );

  it.each(['qwertyuiop', '0987654321', '1qazxsw23e', 'zaq12wsxcd', 'qweasdzxcv'])(
    'refuses a keyboard walk of 10 characters: %s',
    (plain) => {
      expect(isCommon(plain)).toBe(true);
    },
  );

  it.each(['12/05/1985', '1985-05-12', '05 12 1985', '1985051212', '0888879574', '۱۲/۰۵/۱۳۶۴'])(
    'refuses a date or a number shorter than 15 characters: %s',
    (plain) => {
      expect(isCommon(plain)).toBe(true);
    },
  );

  it.each(['tram mango', 'quiet-otter', 'olive7river', 'nR7#kd2Vq9'])(
    'does not refuse an ordinary password of 10 or 11 characters: %s',
    (plain) => {
      expect(isCommon(plain)).toBe(false);
    },
  );

  it.each([
    'Password123456!',
    'Password!123456',
    '123456Password!!',
    'P@ssw0rd-2024!!!',
    'Pa55w0rd 1234567',
    'Pass word 123456!',
    'Summer2024!!!!!!',
    'Football#1234567',
    'IloveYou12345678',
    'Qwerty!!12345678',
    'Dragon_2024_2025',
    'PasswordPassword',
    'p4$$w0rd123456789',
    'Welc0me!12345678',
    'Passw0rd1234567',
    '   Password      ',
    'B1uesky!12345678',
    'Пароль2024!!!!!!',
    'Password123456!x',
    'xPassword123456!',
    'Password1234567a',
    'Dragon!!Dragon!!',
    'P a s s w o r d 1 2 3 4 5 6',
    'Monkey12345678901234!!',
    'Dog12345678901234',
    'Love123456789012!',
  ])('refuses a common word dressed with digits, symbols or substitutions: %s', (plain) => {
    expect(isCommon(plain)).toBe(true);
  });

  it.each([
    'aaaaaaaaaaaaaaaa',
    '1212121212121212',
    'abcabcabcabcabc1',
    '123456789012345',
    '987654321098765',
    'qwertyuiopasdfgh',
    'abcdefghijklmnop',
    '   123456789012345   ',
    '١٢٣٤٥٦٧٨٩٠١٢٣٤٥',
  ])('refuses a simple pattern: %s', (plain) => {
    expect(isCommon(plain)).toBe(true);
  });

  it.each([
    'lantern harbour biscuit',
    'correct-lantern-velvet-otter',
    'Tram mango 47 quietly orbit',
    '7Kq#9!xP2$mL8&vR',
    'my cat eats olives at noon',
    'بازار حلال بریزبن ۱۴۰۵',
    '4829 1037 5561 9204',
    'کلمه عبور 123456!',
    'my qwerty is not my secret',
    '8472910384abc19',
  ])('does not refuse an ordinary passphrase or random password: %s', (plain) => {
    expect(isCommon(plain)).toBe(false);
  });
});

describe('password bases (identity design 6.5, the pattern rule)', () => {
  it('trims decoration at the ends, reads substitutions and drops separators', () => {
    expect(passwordBases('password123456!')).toEqual(['password']);
    expect(passwordBases('123456!password')).toEqual(['password']);
    expect(passwordBases('p@ssw0rd-2024!!')).toEqual(['password', 'psswrd']);
    expect(passwordBases('pass word 123')).toEqual(['password']);
  });

  it("reads '1' inside a word as both 'i' and 'l'", () => {
    expect(passwordBases('b1ue12345')).toEqual(['biue', 'blue', 'bue']);
  });

  it('has no base when too little of the password is a word', () => {
    expect(passwordBases('123456789012345')).toEqual([]);
    expect(passwordBases('12ab34567890123')).toEqual([]);
  });

  it('answers quickly at the longest accepted length', () => {
    const list = new CheckedInCommonPasswords();
    const started = performance.now();
    for (const text of ['a'.repeat(128), 'ab1'.repeat(42), 'x7!'.repeat(42)]) list.isCommon(text);
    expect(performance.now() - started).toBeLessThan(50);
  });

  it('finds the unit a text repeats', () => {
    expect(repeatedUnit('passwordpassword')).toBe('password');
    expect(repeatedUnit('abcabcabc')).toBe('abc');
    expect(repeatedUnit('lantern')).toBe('lantern');
  });

  it('tells a keyboard or alphabet walk from a random string', () => {
    expect(isSimplePattern('asdfghjkl;')).toBe(true);
    expect(isSimplePattern('zyxwvutsrqpo')).toBe(true);
    expect(isSimplePattern('7kq#9!xp2$ml8&vr')).toBe(false);
  });
});
