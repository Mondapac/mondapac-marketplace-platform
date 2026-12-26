import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

// The account hand-off of the guest sign-up roll-up (guest sign-up PR 1.2): identity's
// `SignUpSourcesFacade` answers account ids with where each account was created, and ordering's
// `firstOrdersPaidBefore` takes them. Only reporting's `FacadeGuestSignUpSources` may call either, so
// the ids reach no other code, and where an account was created feeds no reward, price or targeting.
// These checks read the sources, so a new reader fails here and the review sees it.

const SRC = path.resolve(__dirname, '../../src');
const ADAPTER = 'modules/reporting/infrastructure/facade-guest-sign-up-sources.ts';

const FILES = (readdirSync(SRC, { recursive: true }) as string[])
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
  .map((file) => ({
    name: file.split(path.sep).join('/'),
    text: readFileSync(path.join(SRC, file), 'utf8'),
  }));

const filesWith = (pattern: RegExp): string[] =>
  FILES.filter(({ text }) => pattern.test(text))
    .map(({ name }) => name)
    .sort();

describe('where an account was created has one reader', () => {
  it('reads identity’s sign-up sources only in the reporting adapter', () => {
    expect(filesWith(/\.signUpsOf\s*\(/)).toEqual([ADAPTER]);
    expect(filesWith(/\bIDENTITY_SIGN_UP_SOURCES\b/)).toEqual([
      'modules/identity/contracts/sign-up-sources.facade.ts',
      'modules/identity/identity.module.ts',
      'modules/reporting/reporting.module.ts',
    ]);
  });

  it('asks ordering for first orders only in the reporting adapter', () => {
    expect(filesWith(/\.firstOrdersPaidBefore\s*\(/)).toEqual(
      [
        ADAPTER,
        // Ordering's own reader port has the same name.
        'modules/ordering/application/use-cases/first-orders-paid-before.use-case.ts',
      ].sort(),
    );
  });

  it('touches the table only in identity’s repository', () => {
    expect(
      filesWith(/\bidentitySignUpSource\b/).filter((f) => !f.startsWith('generated/')),
    ).toEqual([
      'modules/identity/infrastructure/sign-up-sources/prisma-sign-up-source.repository.ts',
    ]);
  });

  it('reads the totals of the test only for the result card, which hides small groups', () => {
    const CARD =
      'modules/reporting/application/use-cases/view-marketplace-guest-sign-ups.use-case.ts';
    expect(filesWith(/\.totalsByGroup\s*\(/)).toEqual([CARD]);
    expect(filesWith(/\.guestsByGroup\s*\(/)).toEqual([CARD]);
    expect(filesWith(/\.signUpGuests\s*\(/)).toEqual([ADAPTER]);
  });
});
