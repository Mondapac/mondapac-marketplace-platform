import type { CertificationBadge } from '../storefront/types.ts';
import { sealArt } from '@mondapac/ui/seal-art';

// The seal drawings live in packages/ui (seal-art), shared with the admin's badge picker; this file
// is the storefront's badge: the seal of the type's artwork key (or its code), or a text badge.
export { sealArt, SEAL_ARTWORK_KEYS } from '@mondapac/ui/seal-art';

/** The seal on a product tile; a badge without artwork shows its label as a badge. */
export function CertificationSeal({ badge }: { readonly badge: CertificationBadge }) {
  const art = sealArt(badge.artwork ?? badge.type);
  if (!art) return <span className="badge">{badge.label}</span>;
  return (
    <span className="seal" role="img" aria-label={badge.label}>
      {art}
    </span>
  );
}
