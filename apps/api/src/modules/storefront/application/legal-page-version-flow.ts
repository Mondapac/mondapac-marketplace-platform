import { canonicalJson, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { sha256ContentHash } from '../../../platform/hashing/content-hash';
import type { LegalPageVersion } from '../../legal';
import { isLegalPage } from '../domain/templates';
import type { VersionRecord } from './ports/page.repository';
import { live } from './public-flow';
import type { StorefrontDependencies } from './storefront-dependencies';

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
 * Which version of a legal page (terms, privacy, seller terms) people read now, with the hash of its
 * content; with `at`, the one they read at that instant: a published version is kept and its instant
 * never changes. Null when none is published or the page is not a legal one.
 */
export async function legalPageVersion(
  deps: StorefrontDependencies,
  { market }: CallContext,
  input: { readonly key: string; readonly at?: Temporal.Instant },
): Promise<Result<LegalPageVersion | null, never>> {
  const { pages, clock, unitOfWork } = deps;
  const read = await unitOfWork.run<VersionRecord | null, never>(
    market,
    async () => {
      const page = await pages.findSystemPage(market, input.key);
      if (page === null || !isLegalPage(page) || !live(page, input.at ?? clock.now()))
        return ok(null);
      return ok(
        input.at === undefined
          ? await pages.findPublished(market, page.id)
          : await pages.findPublishedAt(market, page.id, input.at),
      );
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
