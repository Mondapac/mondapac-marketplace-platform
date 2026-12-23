import { Suspense } from 'react';
import { FromTheBlogView } from './from-the-blog-view.tsx';
import { blogImages, loadLinkedPosts, type LinkedTarget } from './blog-source.ts';

// "From the blog" (blog upgrade PR 4.6, spec section 8): on a product page and a brand page, the
// newest live posts that link that product or brand (the Links tab of the post editor), at most
// three. The data is joined here, in the site: the page asks the blog's public read with the
// product's id or the brand's address; catalog never reads the blog. The section streams in after
// the page and is simply left out when nothing links the page, the blog is off or the read fails
// or is slow, so the product and brand pages never wait for it or break because of it.

async function Section({ target }: { readonly target: LinkedTarget }) {
  const [posts, images] = await Promise.all([
    loadLinkedPosts(target),
    blogImages().catch(() => null),
  ]);
  return (
    <FromTheBlogView
      posts={posts}
      images={images}
      nowMs={Date.now()}
      headingId={`bl-from-h-${target.kind}`}
    />
  );
}

/** The section, streamed: nothing holds its place while it loads, and nothing shows on a fault. */
export function FromTheBlog({ target }: { readonly target: LinkedTarget }) {
  return (
    <Suspense fallback={null}>
      <Section target={target} />
    </Suspense>
  );
}
