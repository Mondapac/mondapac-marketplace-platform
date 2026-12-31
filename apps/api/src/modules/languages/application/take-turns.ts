import { setImmediate } from 'node:timers/promises';

/**
 * How long the claim checks of a job may hold the event loop at once. The statements of other work wait
 * behind each slice, and a transaction of 240 statements has 5 seconds: slices of a fifth of a second made
 * the first rebuild of the search index after an install fail every time (P2028).
 */
export const TURN_MS = 5;

/** Call it before each check of a long loop: it lets other work run when this one had its time. */
export function takeTurns(): () => Promise<void> {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < TURN_MS) return;
    await setImmediate();
    since = performance.now();
  };
}
