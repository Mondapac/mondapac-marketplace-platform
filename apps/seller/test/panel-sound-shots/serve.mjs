// Builds one panel's harness (apps/<panel>/test/panel-sound-shots) and serves it on a free port.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

export function serveHarness(panel = 'seller') {
  const here = fileURLToPath(new URL(`../../../${panel}/test/panel-sound-shots`, import.meta.url));
  const vite = process.env.VITE_PATH;
  if (!vite) throw new Error('set VITE_PATH to the vite package folder');
  const dist = join(here, 'dist');
  execFileSync(
    'node',
    [
      join(vite, 'bin/vite.js'),
      'build',
      '--config',
      join(here, 'vite.config.mjs'),
      '--logLevel',
      'error',
    ],
    { stdio: ['ignore', 'ignore', 'inherit'], env: process.env },
  );
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    const file = join(dist, extname(path) ? path : 'index.html');
    if (!existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res
      .writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
      .end(readFileSync(file));
  }).listen(0);
  return { server, origin: `http://localhost:${server.address().port}` };
}
