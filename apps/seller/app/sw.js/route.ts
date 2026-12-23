import messages from '../../messages/en.json';
import { workerScript } from '../../src/push/worker-script.ts';

/** The service worker of phone notifications; registered only on a device that turns them on. */
export function GET(): Response {
  return new Response(workerScript(messages.push.worker), {
    headers: {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'no-cache',
    },
  });
}
