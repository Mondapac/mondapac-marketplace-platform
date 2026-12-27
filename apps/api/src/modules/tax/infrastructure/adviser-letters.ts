import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { DocumentVault } from '../../../platform/documents/document-vault';
import { LEGAL_TOPICS } from '../../../platform/market-config/legal-topics';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { ObjectStore } from '../../../platform/storage/object-store';
import { fieldLabel } from '../../../platform/subject-keys/labels';
import type { SubjectKeyService } from '../../../platform/subject-keys/subject-key-service';
import type {
  AdviserLetterVault,
  AdviserPolicy,
  VaultedLetter,
} from '../application/ports/adviser-answers';
import type { AdviserTopic } from '../contracts/adviser-topics.contract';

/** The label of `adviser_letters.data_key_envelope`: the wrapped key of one letter. */
const LETTER_DATA_KEY_LABEL = fieldLabel('tax.adviser-letter.data-key');

/** Built by code; the CHECK `adviser_letters_object_key_check` repeats it. */
export const adviserLetterObjectKey = (id: Id<'TaxAdviserLetter'>): string =>
  `tax/adviser-letters/${id}`;

/**
 * {@link AdviserLetterVault} on the platform's {@link DocumentVault}. A letter belongs to no seller or
 * customer, so it is a subject of its own: destroying its key makes it unreadable for ever.
 */
export class SubjectKeyAdviserLetterVault implements AdviserLetterVault {
  readonly #vault: DocumentVault;

  constructor(
    store: ObjectStore,
    private readonly keys: SubjectKeyService,
  ) {
    this.#vault = new DocumentVault(store, keys, LETTER_DATA_KEY_LABEL);
  }

  async seal(market: MarketContext, id: Id<'TaxAdviserLetter'>, plain: Buffer) {
    await this.keys.createKey(market, id);
    const sealed = await this.#vault.seal(market, id, adviserLetterObjectKey(id), plain);
    if (!sealed.ok) throw new Error('adviser letter: a new key cannot be destroyed');
    return sealed.value;
  }

  put(objectKey: string, stored: Buffer): Promise<void> {
    return this.#vault.put(objectKey, stored);
  }

  async open(market: MarketContext, id: Id<'TaxAdviserLetter'>, letter: VaultedLetter) {
    const opened = await this.#vault.open(market, id, letter);
    return opened.ok ? opened.value : null;
  }

  forget(market: MarketContext, id: Id<'TaxAdviserLetter'>): Promise<void> {
    return this.keys.destroyKey(market, id);
  }

  discard(objectKey: string): Promise<void> {
    return this.#vault.discard(objectKey);
  }
}

/** {@link AdviserPolicy} on the Market config: the settings each reader of a topic also needs. */
export class ConfigAdviserPolicy implements AdviserPolicy {
  constructor(private readonly markets: MarketRegistry) {}

  switchedOn(market: MarketContext): ReadonlySet<AdviserTopic> {
    const { commissionPayouts, promotions, sellers, tax } = this.markets.get(market.marketId);
    // The lawyer's topics: their features follow the answer. Keys of the server or a sign-in method that
    // is off may still hold one; the page says so.
    const on = new Set<AdviserTopic>(LEGAL_TOPICS);
    // Nothing else holds these: the recorded answer is what opens them.
    if (promotions !== undefined) {
      on.add('platform-discounts').add('platform-free-delivery').add('gifts-and-credit');
    }
    if (commissionPayouts !== undefined) on.add('commission').add('own-registration');
    // Left out means enforced, as `sellers` reads it.
    if (sellers !== undefined && sellers.taxRegistrationGate?.enforced !== false) {
      on.add('unregistered-sellers');
    }
    if (tax?.invoice?.enabled === true) on.add('tax-invoice').add('adjustment-document');
    return on;
  }

  letterRetentionDays(market: MarketContext): number | null {
    return this.markets.get(market.marketId).tax?.adviserLetterRetentionDays ?? null;
  }
}
