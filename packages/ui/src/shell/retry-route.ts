/**
 * "Try again" of a route's error page. A tab that was open during a release may ask for a build file
 * that is gone; the browser keeps that failure, so Next's `reset` alone would fail again each time.
 * Only a reload gets the new files. It runs on the reader's own press, never by itself.
 */
export function retryRoute(
  error: Error,
  reset: () => void,
  reload: () => void = () => window.location.reload(),
): void {
  // The name the bundler gives a script or style that did not load.
  if (error.name === 'ChunkLoadError') reload();
  else reset();
}
