import type english from '../../messages/en.json';
import { memberPanelLanguage } from '../../src/i18n/panel-language.ts';
import { workerScript } from '../../src/push/worker-script.ts';

/**
 * The service worker of phone notifications; registered only on a device that turns them on. Its
 * words are in the language of the member who asks: the browser sends the session's cookies. It also
 * asks while nobody is signed in; an error then makes it keep the worker it has, words included.
 */
export async function GET(): Promise<Response> {
  const shown = await memberPanelLanguage();
  if (shown === null) {
    return new Response(null, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
  return new Response(workerScript((shown.messages as typeof english).push.worker), {
    headers: {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'private, no-cache',
    },
  });
}
