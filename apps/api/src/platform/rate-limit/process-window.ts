// Limits of the calls to a paid outside service, counted in this process alone: several instances each
// allow them. They cap cost and abuse; the usage alert at the provider is the guard over all. The
// counters every instance shares are in subject-rate-limits.ts.

/** Counts one more request of `key`; false when it is over a limit, and then nothing is counted. */
export interface ProcessWindow {
  take(key: string): boolean;
}

/** The bucket every new key shares once the table of keys is full. */
const OVERFLOW = '\u0000overflow';

/**
 * `perKey` requests per key and `total` in all per window. Once `maxKeys` keys are counted, new keys
 * share one bucket (also `perKey`), so a flood of distinct addresses neither grows memory nor locks out
 * a key already counted.
 */
export function processWindow(
  perKey: number,
  windowMs: number,
  {
    total = Infinity,
    maxKeys = 10_000,
    now = () => performance.now(),
    onTotalSpent,
  }: {
    readonly total?: number;
    readonly maxKeys?: number;
    readonly now?: () => number;
    /** Called once per window, on the first request refused because the total is spent. */
    readonly onTotalSpent?: () => void;
  } = {},
): ProcessWindow {
  const keys = Math.min(maxKeys, total);
  let windowStart = now();
  let counts = new Map<string, number>();
  let all = 0;
  let reported = false;
  return {
    take(raw) {
      const at = now();
      if (at - windowStart >= windowMs) {
        windowStart = at;
        counts = new Map();
        all = 0;
        reported = false;
      }
      if (all >= total) {
        if (!reported) onTotalSpent?.();
        reported = true;
        return false;
      }
      const key = counts.has(raw) || counts.size < keys ? raw : OVERFLOW;
      const used = counts.get(key) ?? 0;
      if (used >= perKey) return false;
      counts.set(key, used + 1);
      all += 1;
      return true;
    },
  };
}
