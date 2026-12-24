import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { storedShopSlug } from '../../domain/shop-slug';
import type { PublishedStore, StoreCertificateLabel } from '../../domain/published-store';
import type { StoreCertificateLabels } from '../ports/store-certificate-labels';
import type { StoreProfileLocalesPolicy } from '../ports/store-profile-locales';
import {
  eligibleOnly,
  failClosed,
  publishedStoresOf,
  readApproved,
  type PublishedStoresDependencies,
  type PublishedStoresUnavailable,
} from '../published/read-published-stores';

export interface PublishedStoreReadInput {
  readonly slug: string;
  /**
   * Also answer the store's certificate labels, in `locale` (a language tag) where the type has
   * it, else in the Market's default locale. Left out by callers that do not show them (the buyer
   * assistant), which then get no `certifications` field at all.
   */
  readonly certificates?: { readonly locale?: string };
}

/** The longest a store page waits for its certificate labels; after it they are "not known". */
export const STORE_CERTIFICATES_DEADLINE_MS = 1500;

export interface PublishedStoreReadDependencies extends PublishedStoresDependencies {
  readonly localesPolicy: StoreProfileLocalesPolicy;
  readonly storeCertificates: StoreCertificateLabels;
}

export type PublishedStoreReadFailure =
  { readonly code: 'sellers.store-not-found' } | PublishedStoresUnavailable;

/**
 * `sellers.published-store-read` (slice 12; sellers design 7.1 `publishedStoreProfile`): the
 * buyer site's store page. Rule `anonymous`. Resolves only a `held` slug, never a retired one,
 * and answers `sellers.store-not-found` unless the seller may sell now (Hassan M5): an unknown
 * slug, a malformed one, a retired one and a seller that may not sell answer alike. Allow-listed
 * public fields only (AC 25). The clear columns come first; the About text is the one encrypted
 * field (sellers design 8.1) and is opened through the bounded cache of Hassan M5 (see
 * `PublishedAboutCache`), only for a store that may sell now; the logo and the banner are refs
 * (`id`, `width`, `height`) to the image route, never a URL or an object key. The certificate
 * labels are asked only for a store that may sell now; a slow or failed read of them is `null` and
 * never takes the page down.
 */
export class PublishedStoreRead extends UseCase<
  PublishedStoreReadInput,
  PublishedStore,
  PublishedStoreReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.published-store-read',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PublishedStoreReadDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: PublishedStoreReadInput,
  ): Promise<Result<PublishedStore, PublishedStoreReadFailure>> {
    const slug = storedShopSlug(input.slug);
    if (slug === null) return err({ code: 'sellers.store-not-found' });
    const read = await failClosed(context, 'published-store-read', async () => {
      const store = await readApproved(this.deps, context, (repository) =>
        repository.approvedStoreBySlug(context.market, slug),
      );
      if (store === null) return null;
      const [eligible] = await eligibleOnly(this.deps, context, [store]);
      if (eligible === undefined) return null;
      const [published] = await publishedStoresOf(this.deps, context, [eligible]);
      if (published === undefined) return null;
      const { certificates } = input;
      const [profile, certifications] = await Promise.all([
        this.deps.publishedContent.profileOf(context, eligible.sellerId),
        certificates === undefined
          ? undefined
          : this.#certificatesOf(context, eligible.sellerId, certificates.locale),
      ]);
      const page = { ...published, ...profile };
      return certifications === undefined ? page : { ...page, certifications };
    });
    if (!read.ok) return read;
    return read.value === null ? err({ code: 'sellers.store-not-found' }) : ok(read.value);
  }

  async #certificatesOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
    locale: string | undefined,
  ): Promise<readonly StoreCertificateLabel[] | null> {
    const { defaultLocale } = this.deps.localesPolicy.locales(context.market);
    // `fa-AF` reads `fa` before the default: locales of the texts are bare language codes (ADR-0057).
    const locales =
      locale === undefined ? [defaultLocale] : [locale, locale.split('-')[0]!, defaultLocale];
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), STORE_CERTIFICATES_DEADLINE_MS);
    });
    try {
      return await Promise.race([
        this.deps.storeCertificates.heldBy(context, sellerId, locales).catch(() => null),
        late,
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}
