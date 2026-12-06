/** A freshly minted secret and its SHA-256: the secret goes to its holder once, the hash is kept. */
export interface MintedPreviewSecret {
  readonly secret: string;
  readonly hash: Uint8Array;
}

/**
 * The secrets of a staff preview: the one-time link token and the preview cookie. Each is 32 bytes
 * from the system random source (base64url with a prefix that names it); only its SHA-256 is
 * stored. `hashOf` answers null for anything that is not shaped like a secret of that kind.
 */
export interface PreviewSecrets {
  mint(kind: 'link' | 'cookie'): MintedPreviewSecret;
  hashOf(kind: 'link' | 'cookie', presented: unknown): Uint8Array | null;
}

export const PREVIEW_SECRETS = Symbol('PREVIEW_SECRETS');
