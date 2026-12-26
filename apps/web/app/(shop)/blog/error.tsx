'use client';

import { BlogFailed } from '../../../src/blog/blog-lists.tsx';

/** A blog read failed: the card with Try again (nothing was changed). */
export default function BlogError({ reset }: { readonly reset: () => void }) {
  return <BlogFailed onRetry={reset} />;
}
