/**
 * What fails for good in a tab from before a release: a script or style that is gone, and a server
 * action whose id the new build does not know. The names are the bundler's and Next's.
 */
const OLD_BUILD = new Set(['ChunkLoadError', 'UnrecognizedActionError']);

/**
 * "Try again" of a route's error page. A tab that was open during a release asks for things of
 * the old build; that fails again on each render, and only a reload gets the new files. In any other
 * case Next's `retry` reads the page from the server again (its `reset` only draws the same failure
 * again). Both run on the reader's own press, never by themselves.
 */
export function retryRoute(
  error: Error,
  retry: () => void,
  reload: () => void = () => window.location.reload(),
): void {
  if (OLD_BUILD.has(error.name)) reload();
  else retry();
}
