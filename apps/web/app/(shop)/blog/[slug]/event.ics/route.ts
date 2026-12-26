import { calendarFile } from '../../../../../src/blog/blog-event.ts';
import { blogPostHref } from '../../../../../src/blog/blog-model.ts';
import { loadBlogPost } from '../../../../../src/blog/blog-source.ts';
import { DEFAULT_LOCALE } from '../../../../../src/i18n/locale.ts';
import { requestOrigin } from '../../../../../src/seo/metadata.ts';

export const dynamic = 'force-dynamic';

const NOT_FOUND = () =>
  new Response('Not found', {
    status: 404,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });

/**
 * The calendar file (`.ics`) of a live event post: "Add to calendar". One event, times in UTC, in
 * the default language. Anything else (not an event, unknown, taken off, cancelled, postponed
 * with no new date yet, or over) is a 404; an outage is a 503.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await context.params;
  let answer;
  try {
    answer = await loadBlogPost(slug, DEFAULT_LOCALE);
  } catch {
    return new Response('Unavailable', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  if (answer.kind !== 'found') return NOT_FOUND();
  const post = answer.value;
  const event = post.event;
  if (
    event === undefined ||
    event.status === 'cancelled' ||
    event.status === 'postponed' ||
    Date.parse(event.endsAt) <= Date.now()
  )
    return NOT_FOUND();
  const origin = await requestOrigin();
  const body = calendarFile({
    id: post.id,
    title: post.title,
    excerpt: post.excerpt,
    event,
    host: origin === undefined ? 'mondapac' : new URL(origin).hostname,
    ...(origin === undefined ? {} : { url: new URL(blogPostHref(post.slug), origin).href }),
    now: new Date().toISOString(),
  });
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="${post.slug}.ics"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
