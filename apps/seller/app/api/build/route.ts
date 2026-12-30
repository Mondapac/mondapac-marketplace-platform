/** The build this server runs; a tab compares it with its own (docs/design/open-tabs-during-a-release.md). */
export function GET(): Response {
  return new Response(process.env.NEXT_PUBLIC_BUILD_ID, {
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}
