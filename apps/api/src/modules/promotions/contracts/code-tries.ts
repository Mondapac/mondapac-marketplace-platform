// The limit on trying discount codes (marketing build R2). One count shared by every place where a
// customer can type a code: the cart and checkout summaries, Pay, and any later one (the Rewards
// box). Each passes the counters of the platform's shared table, class `checkout-payment`
// (10-minute windows), and calls this, so a guesser gets one allowance and not one per box.

/** Wrong codes one customer account may try in a window. */
export const CODE_TRIES_PER_ACCOUNT = 10;
/**
 * Wrong codes one client origin may try in a window, over all its accounts: wider, because a
 * household or an office shares an address, and still far below what guessing a code takes.
 */
export const CODE_TRIES_PER_ORIGIN = 30;

/** The counters, as the caller's own port gives them. A counter that cannot be read rejects. */
export interface CodeTryCounters {
  /** Counts one try of the subject: the window's count, this one included. */
  count(subject: string): Promise<{ readonly count: number; readonly retryAfterSeconds: number }>;
  /** Takes one counted try back. */
  giveBack(subject: string): Promise<void>;
}

export type CodeTry =
  | { readonly kind: 'throttled'; readonly retryAfterSeconds: number }
  /** `settle` must be called once the answer is known: only a wrong code stays counted. */
  | { readonly kind: 'open'; settle(wrong: boolean): Promise<void> };

/**
 * Opens one try of a code. The try is counted before the code is looked at, so many requests sent
 * at the same moment cannot get past the limit, and it is given back when the code turned out not
 * to be a wrong guess: a buyer whose code works is never throttled for changing the cart. Over the
 * limit nothing about the code is said. Rejects when a counter cannot be read (fail closed).
 */
export async function openCodeTry(
  counters: CodeTryCounters,
  who: {
    readonly marketId: string;
    readonly accountId: string;
    /** The client origin; one that is not known shares a single count (never no limit). */
    readonly origin: string | null;
  },
): Promise<CodeTry> {
  const account = `discount-code:${who.marketId}:${who.accountId}`;
  const origin = `discount-code-origin:${who.marketId}:${who.origin ?? 'unknown'}`;
  const byAccount = await counters.count(account);
  // An account over its limit does not use up the allowance of the others at its address.
  if (byAccount.count > CODE_TRIES_PER_ACCOUNT) {
    return { kind: 'throttled', retryAfterSeconds: byAccount.retryAfterSeconds };
  }
  // A give-back that fails leaves the try counted: the stricter side, and no reason to fail.
  const giveBack = (subject: string) => counters.giveBack(subject).catch(() => undefined);
  const byOrigin = await counters.count(origin);
  if (byOrigin.count > CODE_TRIES_PER_ORIGIN) {
    await giveBack(account);
    return { kind: 'throttled', retryAfterSeconds: byOrigin.retryAfterSeconds };
  }
  return {
    kind: 'open',
    async settle(wrong) {
      if (wrong) return;
      await Promise.all([giveBack(account), giveBack(origin)]);
    },
  };
}
