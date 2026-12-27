import { createHash, createHmac, type Hash, type Hmac } from 'node:crypto';
import { SignatureV4 } from '@smithy/signature-v4';

/** The long-lived access key of one IAM user. A secret: never log this object. */
export interface AwsAccessKey {
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
}

/** One POST to a regional AWS endpoint; the host and the path are constants of the caller. */
export interface AwsPost {
  readonly host: string;
  readonly path: string;
  readonly region: string;
  /** The service name in the credential scope. */
  readonly service: 'ses' | 'sts';
  readonly contentType: string;
  readonly body: string;
}

type Source = string | ArrayBuffer | ArrayBufferView;
const bytesOf = (data: Source): string | Uint8Array =>
  typeof data === 'string'
    ? data
    : ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data);

/** SHA-256 of Node as the signer's hash: a plain hash, or an HMAC when it gets a secret. */
class NodeSha256 {
  readonly #hash: Hash | Hmac;
  constructor(secret?: Source) {
    this.#hash =
      secret === undefined ? createHash('sha256') : createHmac('sha256', bytesOf(secret));
  }
  update(data: Uint8Array): void {
    this.#hash.update(data);
  }
  digest(): Promise<Uint8Array> {
    return Promise.resolve(new Uint8Array(this.#hash.digest()));
  }
}

/**
 * The headers of the request, signed with AWS's own signer (Signature Version 4). `host` is signed and
 * left out of the answer: the HTTP client sets it from the address.
 */
export async function signedAwsHeaders(
  { host, path, region, service, contentType, body }: AwsPost,
  credentials: AwsAccessKey,
  at: Date,
): Promise<Readonly<Record<string, string>>> {
  const signer = new SignatureV4({ service, region, credentials, sha256: NodeSha256 });
  const signed = await signer.sign(
    {
      ...{ method: 'POST', protocol: 'https:', hostname: host, path },
      headers: { host, 'content-type': contentType },
      body,
    },
    { signingDate: at },
  );
  // `fetch` sets the host itself, from the address.
  return Object.fromEntries(Object.entries(signed.headers).filter(([name]) => name !== 'host'));
}
