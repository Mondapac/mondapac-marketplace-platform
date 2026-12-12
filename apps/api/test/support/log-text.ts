import type { LogLine } from './test-app';

/**
 * The logged text a leak check runs on, without the logger's own changing fields. A millisecond
 * `time` or a random `correlationId` can contain a short digit string (a 6-digit one-time code)
 * by chance, so a raw substring check on them fails now and then. Same fix as the orders
 * shipments log check (PR 980).
 */
export function loggedText(lines: readonly LogLine[]): string {
  return JSON.stringify(
    lines.map((line) => {
      const { time, pid, hostname, correlationId, ...rest } = line;
      void [time, pid, hostname, correlationId];
      return rest;
    }),
  );
}

/**
 * True when `secret` appears in `text`. A secret made only of digits (a one-time code) counts
 * only as a whole number, so it is not found inside a longer number such as an expiry in
 * milliseconds.
 */
export function logsContain(text: string, secret: string): boolean {
  if (!/^\d+$/.test(secret)) return text.includes(secret);
  return new RegExp(`(?<!\\d)${secret}(?!\\d)`).test(text);
}
