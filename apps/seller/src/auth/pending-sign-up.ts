// Where a seller sign-up stands in this tab (ADR-0071 decision 6), so a reload, or a phone that
// drops the page while the person reads the mail, comes back to the same step. The API has no route
// that tells it. sessionStorage ends with the tab; it holds the address and times, never the
// reference, the code or the password. Storage can be blocked, so every access is guarded and the
// page works without it, except after a reload.
const KEY = 'mp.pending-sign-up';

export type PendingSignUp =
  | {
      readonly step: 'code';
      readonly email: string;
      /** When the code ends and when a new one may be asked for, by this device's clock. */
      readonly codeEndsAt: number;
      readonly resendAt: number;
    }
  | { readonly step: 'password'; readonly email: string; readonly endsAt: number };

export function keepSignUp(pending: PendingSignUp): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(pending));
  } catch {
    // Blocked storage: only a reload is lost.
  }
}

export function forgetSignUp(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Blocked storage: nothing was kept.
  }
}

export function recallSignUp(now: number = Date.now()): PendingSignUp | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Record<string, unknown> | null;
    if (raw === null || typeof raw['email'] !== 'string') return null;
    const { step, email, codeEndsAt, resendAt, endsAt } = raw;
    if (step === 'code' && typeof codeEndsAt === 'number' && typeof resendAt === 'number')
      return { step, email, codeEndsAt, resendAt };
    if (step === 'password' && typeof endsAt === 'number' && endsAt > now)
      return { step, email, endsAt };
    return null;
  } catch {
    return null;
  }
}
