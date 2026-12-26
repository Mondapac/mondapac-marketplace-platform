import { err, ok } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import type { SubjectKeyService } from '../../src/platform/subject-keys/subject-key-service';

type Keyed = Promise<Result<string, { readonly code: 'subject-key.destroyed' }>>;

/** Subject keys as a readable tag bound to Market, subject and field label. */
export class TaggedSubjectKeys {
  destroyed = false;

  encrypt(market: MarketContext, subject: Id, field: string, plain: string): Keyed {
    if (this.destroyed) return Promise.resolve(err({ code: 'subject-key.destroyed' }));
    const tagged = `${market.marketId}|${subject}|${field}|${plain}`;
    return Promise.resolve(ok(`v1.${Buffer.from(tagged).toString('base64url')}`));
  }

  decrypt(market: MarketContext, subject: Id, field: string, cipher: string): Keyed {
    if (this.destroyed) return Promise.resolve(err({ code: 'subject-key.destroyed' }));
    const plain = Buffer.from(cipher.slice(3), 'base64url').toString();
    const prefix = `${market.marketId}|${subject}|${field}|`;
    if (!plain.startsWith(prefix)) return Promise.reject(new Error('does not authenticate'));
    return Promise.resolve(ok(plain.slice(prefix.length)));
  }

  /** The port; the methods these tests do not reach are absent. */
  get port(): SubjectKeyService {
    return this as unknown as SubjectKeyService;
  }
}
