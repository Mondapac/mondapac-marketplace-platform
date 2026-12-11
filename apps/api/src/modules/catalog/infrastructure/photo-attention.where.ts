import type { Prisma } from '../../../generated/prisma/client';

// «Photo needs attention» (photo studio 3d, catalog design 3.19m): a product the shop shows whose
// published version holds a photo the studio's quality check warned about. One definition for the
// Work queue count and the product list filter, so the queue's number is the list's total. A photo
// an admin marked «Looks fine» (photo studio 3d-2) no longer counts, until it is replaced.

/**
 * A clean photo (not taken down) with at least one quality warning that no admin marked «Looks
 * fine», checked before `before` if given.
 */
export const warnedPhoto = (before?: Date): Prisma.CatalogProductImageWhereInput => ({
  state: 'clean',
  looksFine: { none: {} },
  quality: {
    some: {
      NOT: { flags: { isEmpty: true } },
      ...(before === undefined ? {} : { checkedAt: { lt: before } }),
    },
  },
});

/** A published, not paused product whose published version shows a {@link warnedPhoto}. */
export const productWithWarnedPhoto = (before?: Date): Prisma.CatalogProductWhereInput => ({
  status: 'published',
  pausedAt: null,
  publishedRevision: { is: { images: { some: { image: warnedPhoto(before) } } } },
});

/** The quality rows behind {@link productWithWarnedPhoto}: warned photos of a shown version. */
export const warnedQualityOfShownPhoto = (): Prisma.CatalogProductImageQualityWhereInput => ({
  NOT: { flags: { isEmpty: true } },
  image: {
    state: 'clean',
    looksFine: { none: {} },
    revisionImages: {
      some: { revision: { publishedOf: { some: { status: 'published', pausedAt: null } } } },
    },
  },
});
