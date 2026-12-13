// Throwaway codespace branch only: puts Mailpit (localhost:8025) behind a password on port 8026,
// so its tunnel can be shared with the team. The password is in .local/share/mail-auth (mode 600).
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';

const expected = Buffer.from(`Basic ${Buffer.from(readFileSync(process.argv[2], 'utf8').trim()).toString('base64')}`);

http
  .createServer((req, res) => {
    const given = Buffer.from(req.headers.authorization ?? '');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Mailpit"' }).end('Sign in');
      return;
    }
    const headers = { ...req.headers, host: 'localhost:8025' };
    delete headers.authorization;
    const upstream = http.request(
      { host: '127.0.0.1', port: 8025, path: req.url, method: req.method, headers },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      },
    );
    upstream.on('error', () => res.writeHead(502).end('Mailpit is not answering'));
    req.pipe(upstream);
  })
  .listen(8026, '127.0.0.1');
