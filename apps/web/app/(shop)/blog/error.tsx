'use client';

import { retryRoute } from '@mondapac/ui/retry-route';
import { BlogFailed } from '../../../src/blog/blog-lists.tsx';

/** A blog read failed: the card with Try again (nothing was changed). */
export default function BlogError({
  error,
  retry,
}: {
  readonly error: Error;
  readonly retry: () => void;
}) {
  return <BlogFailed onRetry={() => retryRoute(error, retry)} />;
}
