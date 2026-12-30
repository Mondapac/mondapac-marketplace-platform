import type english from '../../messages/en.json';
import { readPanelLanguage } from '../../src/i18n/panel-language.ts';
import { workerScript } from '../../src/push/worker-script.ts';

/**
 * The service worker of phone notifications; registered only on a device that turns them on. Its
 * words are in the language of whoever asks: the browser sends the session's cookies, and asks again
 * when a page of the panel opens, so a new choice of language reaches the phone by itself.
 */
export async function GET(): Promise<Response> {
  const { messages } = await readPanelLanguage();
  return new Response(workerScript((messages as typeof english).push.worker), {
    headers: {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'private, no-cache',
    },
  });
}
