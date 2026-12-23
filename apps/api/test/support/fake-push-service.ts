import {
  createDecipheriv,
  createECDH,
  createPublicKey,
  hkdfSync,
  randomBytes,
  verify,
} from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { PushFetch } from '../../src/modules/notifications/infrastructure/web-push-transport';
import type { PushSubscriptionData } from '../../src/modules/notifications/domain/push-device';

// A browser and a push service for tests, on this machine only: nothing here or in a spec that uses
// it ever calls FCM, Mozilla, Apple or Microsoft. The browser makes a real key pair and decrypts what
// arrives by RFC 8291 with Node's own crypto, not with the library that encrypted it.

/** A VAPID pair made for this run; no key is kept in the repository. */
export function vapidForTest() {
  const curve = createECDH('prime256v1');
  curve.generateKeys();
  return {
    publicKey: curve.getPublicKey().toString('base64url'),
    // Left-padded: Node drops leading zero bytes of a private key.
    privateKey: Buffer.concat([Buffer.alloc(32), curve.getPrivateKey()])
      .subarray(-32)
      .toString('base64url'),
    subject: 'mailto:push@example.com',
  };
}

/** One browser with a subscription at `endpoint`. */
export class FakeBrowser {
  readonly #curve = createECDH('prime256v1');
  readonly #auth = randomBytes(16);

  constructor(readonly endpoint: string) {
    this.#curve.generateKeys();
  }

  get subscription(): PushSubscriptionData {
    return {
      endpoint: this.endpoint,
      p256dh: this.#curve.getPublicKey().toString('base64url'),
      auth: this.#auth.toString('base64url'),
    };
  }

  /** RFC 8291 3.4 and RFC 8188 2: one `aes128gcm` record. */
  decrypt(body: Buffer): unknown {
    const salt = body.subarray(0, 16);
    const keyLength = body.readUInt8(20);
    const serverKey = body.subarray(21, 21 + keyLength);
    const record = body.subarray(21 + keyLength);
    const own = this.#curve.getPublicKey();
    const shared = this.#curve.computeSecret(serverKey);
    const info = Buffer.concat([Buffer.from('WebPush: info\0'), own, serverKey]);
    const ikm = Buffer.from(hkdfSync('sha256', shared, this.#auth, info, 32));
    const derive = (label: string, length: number) =>
      Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from(`${label}\0`), length));
    const decipher = createDecipheriv(
      'aes-128-gcm',
      derive('Content-Encoding: aes128gcm', 16),
      derive('Content-Encoding: nonce', 12),
    );
    decipher.setAuthTag(record.subarray(-16));
    const plain = Buffer.concat([decipher.update(record.subarray(0, -16)), decipher.final()]);
    // The last record ends with the byte 2 and any padding.
    return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString('utf8'));
  }
}

/** The claims of a VAPID header (RFC 8292), once its signature is verified with the key it names. */
export function vapidClaimsOf(authorization: string): { key: string; claims: unknown } {
  const match = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(\S+)$/.exec(authorization);
  if (match === null) throw new Error('not a VAPID header');
  const [, header, payload, signature, key] = match as unknown as string[];
  const point = Buffer.from(key!, 'base64url');
  const publicKey = createPublicKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: point.subarray(1, 33).toString('base64url'),
      y: point.subarray(33).toString('base64url'),
    },
  });
  const valid = verify(
    'sha256',
    Buffer.from(`${header}.${payload}`),
    { key: publicKey, dsaEncoding: 'ieee-p1363' },
    Buffer.from(signature!, 'base64url'),
  );
  if (!valid) throw new Error('the VAPID signature does not verify');
  return { key: key!, claims: JSON.parse(Buffer.from(payload!, 'base64url').toString('utf8')) };
}

export interface ReceivedPush {
  /** The address the server meant to call. */
  readonly endpoint: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: Buffer;
}

/** A push service on loopback. `answer` decides each status; `hang` never answers, `drop` ends the connection. */
export class FakePushService {
  readonly received: ReceivedPush[] = [];
  answer: (endpoint: string) => number | 'hang' | 'drop' = () => 201;
  #server: Server | undefined;
  #base = '';

  async start(): Promise<void> {
    this.#server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        const endpoint = String(request.headers['x-test-endpoint']);
        this.received.push({ endpoint, headers: request.headers, body: Buffer.concat(chunks) });
        const status = this.answer(endpoint);
        if (status === 'hang') return;
        if (status === 'drop') return void request.socket.destroy();
        response.writeHead(status, status >= 300 && status < 400 ? { location: '/elsewhere' } : {});
        response.end('a body nobody reads');
      });
    });
    await new Promise<void>((resolve) => this.#server!.listen(0, '127.0.0.1', resolve));
    this.#base = `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}/push`;
  }

  async stop(): Promise<void> {
    this.#server?.closeAllConnections();
    await new Promise<void>((resolve) => this.#server?.close(() => resolve()));
  }

  /** The transport's `fetch`: every request goes to this server, whatever address it names. */
  readonly fetch: PushFetch = (url, init) =>
    fetch(this.#base, { ...init, headers: { ...init.headers, 'x-test-endpoint': url } });
}
