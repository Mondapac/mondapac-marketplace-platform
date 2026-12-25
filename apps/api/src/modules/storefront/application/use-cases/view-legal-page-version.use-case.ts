import { canonicalJson, ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { sha256ContentHash } from '../../../../platform/hashing/content-hash';
import type { LegalPageVersion } from '../../../legal';
import { isLegalPage } from '../../domain/templates';
import type { VersionRecord } from '../ports/page.repository';
import { live } from '../public-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/**
 * SHA-256 over the RFC 8785 canonical JSON of the version's stored `placements` and `layout`: all
 * of the page's text as the admin wrote it. The content is public, so the plain hash is enough and
 * anyone can recompute it from the row. Never change what goes in: stored hashes would not match.
 */
function textHashOf(version: Pick<VersionRecord, 'placements' | 'layout'>) {
  const { placements, layout } = version;
  const canonical = canonicalJson({ placements, layout });
  if (!canonical.ok) {
    throw new TypeError(`legal page: the content is not canonical (${canonical.error.problem})`);
  }
  return sha256ContentHash(new TextEncoder().encode(canonical.value));
}

/**
 * `storefront.view-legal-page-version`: which version of a legal page (terms, privacy, seller
 * terms) people read now, with the hash of its content, for the acceptance legal records (VER-11).
 * Null when none is published or the page is not a legal one. Rule `anonymous`: the public page
 * route already shows the content. In-process only, through legal's registry.
 */
export class ViewLegalPageVersion extends UseCase<
  { readonly key: string },
  LegalPageVersion | null
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-legal-page-version',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: { readonly key: string }) {
    const { market } = context;
    const { pages, clock, unitOfWork } = this.deps;
    const read = await unitOfWork.run<VersionRecord | null, never>(
      market,
      async () => {
        const page = await pages.findSystemPage(market, input.key);
        if (page === null || !isLegalPage(page) || !live(page, clock.now())) return ok(null);
        return ok(await pages.findPublished(market, page.id));
      },
      { readOnly: true },
    );
    if (!read.ok) return read;
    const version = read.value;
    if (version === null || version.publishedAt === null) return ok(null);
    return ok({
      versionId: version.id,
      versionNo: version.versionNo,
      publishedAt: version.publishedAt,
      textHash: textHashOf(version),
    });
  }
}
