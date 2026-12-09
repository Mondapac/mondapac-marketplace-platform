import type { BadgeTone } from '@mondapac/ui';

/** The access states of a seller, as the review read names them. */
export const ACCESS = ['pending', 'approved', 'rejected', 'suspended'];

export const ACCESS_TONE: Record<string, BadgeTone> = {
  approved: 'success',
  pending: 'attention',
  rejected: 'critical',
  suspended: 'critical',
};
