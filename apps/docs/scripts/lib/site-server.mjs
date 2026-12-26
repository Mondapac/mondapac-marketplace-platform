// Hands out the files of a built edition.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';

const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml',
};
const isFile = (path) => existsSync(path) && statSync(path).isFile();

/** A server of the folder `root`; the caller chooses the port. */
export const siteServer = (root) =>
  createServer((request, response) => {
    let path;
    try {
      path = normalize(decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
    } catch {
      response.writeHead(400).end();
      return;
    }
    const wanted = join(root, path);
    const inside = wanted === root || wanted.startsWith(root + sep);
    const file = [wanted, join(wanted, 'index.html')].find((one) => inside && isFile(one));
    const send = file ?? join(root, '404.html');
    response.writeHead(file ? 200 : 404, {
      'content-type': TYPES[extname(send)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    createReadStream(send).pipe(response);
  });
