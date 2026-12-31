// Stands between the backup container and the local stand-in for S3, and is as strict as the real bucket:
// nothing may be deleted, and an upload without a checksum is refused (a bucket with Object Lock does that).
import http from 'node:http';

const TARGET = { host: 'storage', port: 8333 };
http
  .createServer((request, response) => {
    const { method, url, headers } = request;
    const refuse = (why) => {
      console.log(`REFUSED ${method} ${url} ${why}`);
      request.resume();
      response.writeHead(403).end('<Error><Code>AccessDenied</Code></Error>');
    };
    if (method === 'DELETE' || (method === 'POST' && /[?&]delete\b/.test(url)))
      return refuse('delete');
    const upload = method === 'PUT' && Number(headers['content-length'] ?? 0) > 0;
    if (
      upload &&
      !Object.keys(headers).some((name) =>
        /^(content-md5|x-amz-trailer|x-amz-checksum-.*)$/.test(name),
      )
    )
      return refuse('no checksum');
    const onward = http.request({ ...TARGET, method, path: url, headers }, (answer) => {
      response.writeHead(answer.statusCode, answer.headers);
      answer.pipe(response);
    });
    onward.on('error', () => response.destroy());
    request.pipe(onward);
  })
  .listen(9000);
