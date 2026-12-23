// Talks to Chromium directly: Playwright switches the background limits off and keeps every page
// "visible", which is what this check is about.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { serveHarness } from './serve.mjs';

const seconds = Number(process.argv[2] ?? 90);
const { server, origin } = serveHarness();
const profile = mkdtempSync(join(tmpdir(), 'panel-sound-'));
const browser = spawn(process.env.CHROMIUM, [
  '--headless=new',
  '--no-sandbox',
  '--remote-debugging-port=0',
  `--user-data-dir=${profile}`,
  'about:blank',
]);
const endpoint = await new Promise((resolve) => {
  browser.stderr.on('data', (chunk) => {
    const found = /ws:\/\/\S+/.exec(String(chunk));
    if (found) resolve(found[0]);
  });
});
const socket = new WebSocket(endpoint);
await new Promise((resolve) => (socket.onopen = resolve));
let last = 0;
const pending = new Map();
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  pending.get(message.id)?.(message.result ?? message.error);
};
const send = (method, params = {}, sessionId) =>
  new Promise((resolve) => {
    last += 1;
    pending.set(last, resolve);
    socket.send(JSON.stringify({ id: last, method, params, sessionId }));
  });
const { targetId } = await send('Target.createTarget', {
  url: `${origin}/orders?order=${seconds}`,
});
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
const read = async (expression) =>
  (await send('Runtime.evaluate', { expression, returnByValue: true }, sessionId)).result.value;
await wait(2_000);
// A real click lets the page play sound.
for (const type of ['mousePressed', 'mouseReleased']) {
  await send(
    'Input.dispatchMouseEvent',
    { type, x: 400, y: 200, button: 'left', clickCount: 1 },
    sessionId,
  );
}
await wait(500);
const other = await send('Target.createTarget', { url: 'about:blank' });
await send('Target.activateTarget', { targetId: other.targetId });
await wait(500);
console.log('tab:', await read('document.visibilityState'));
await wait((seconds + 65) * 1000);
const log = await read('window.soundLog');
console.log('order arrived at', seconds, 's; asked at', log.polls.join(' '));
console.log('rang at', log.rings.join(' ') || 'never');
socket.close();
browser.kill();
await new Promise((resolve) => browser.once('exit', resolve));
server.close();
rmSync(profile, { recursive: true, force: true });
