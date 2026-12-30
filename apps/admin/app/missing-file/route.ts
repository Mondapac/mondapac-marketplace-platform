/**
 * A build file or icon that does not exist (`MISSING_FILES` in next.config.ts). The page for unknown
 * addresses would else answer it with HTML and status 200, and a tab that was open during a release
 * would wait for its old script without end. A plain 404 makes the browser report the failure.
 */
export function GET(): Response {
  return new Response('Not Found', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}
