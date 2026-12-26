// Where a seller sign-up stands in this tab (ADR-0071 decision 6), so a reload, or a phone that
// drops the page while the person reads the mail, comes back to the same step. The API has no route
// that tells it. sessionStorage ends with the tab; it holds the address and times, never the
// reference, the code or the password. Storage can be blocked, so every access is guarded and the
// page works without it, except after a reload.
const KEY = 'mp.pending-sign-up';

/** How long after a code ended the API still sends a new one (its cookie then ends too). */
const RESEND_WINDOW_MS = 30 * 60 * 1000;

export type PendingSignUp = (
  | {
      readonly step: 'code';
      readonly email: string;
      /** When the code ends and when a new one may be asked for, by this device's clock. */
      readonly codeEndsAt: number;
      readonly resendAt: number;
      /** A new code was asked for: whether its mail went out is never known. */
      readonly askedAgain?: true;
    }
  | { readonly step: 'password'; readonly email: string; readonly endsAt: number }
  /** Too many wrong codes for this address: nothing works for it before `until`. */
  | { readonly step: 'locked'; readonly email: string; readonly until: number }
) & {
  /** Another sign-up was asked for in this tab: only the person says that this one goes on. */
  readonly ask?: true;
};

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

/** Another sign-up was asked for in this tab: the kept one goes on only when the person says so. */
export function askBeforeResume(): void {
  const open = recallSignUp();
  if (open !== null && open.step !== 'locked') keepSignUp({ ...open, ask: true });
}

/** The kept sign-up while it can still go on; anything else is removed. */
export function recallSignUp(now: number = Date.now()): PendingSignUp | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Record<string, unknown> | null;
    if (raw === null) return null;
    const { step, email, codeEndsAt, resendAt, endsAt, until } = raw;
    const ask = raw['ask'] === true ? { ask: true as const } : {};
    if (typeof email === 'string') {
      if (
        step === 'code' &&
        typeof codeEndsAt === 'number' &&
        typeof resendAt === 'number' &&
        codeEndsAt + RESEND_WINDOW_MS > now
      )
        return {
          step,
          email,
          codeEndsAt,
          resendAt,
          ...(raw['askedAgain'] === true ? { askedAgain: true as const } : {}),
          ...ask,
        };
      if (step === 'password' && typeof endsAt === 'number' && endsAt > now)
        return { step, email, endsAt, ...ask };
      if (step === 'locked' && typeof until === 'number' && until > now)
        return { step, email, until };
    }
    forgetSignUp();
    return null;
  } catch {
    forgetSignUp();
    return null;
  }
}
