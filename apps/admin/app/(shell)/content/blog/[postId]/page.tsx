import { LoadError } from '@mondapac/ui';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { PostEditor } from '../../../../../src/blog/editor/post-editor.tsx';
import {
  BLOG_EDIT_PERMISSION,
  BLOG_MEDIA_EDIT_PERMISSION,
  BLOG_READ_PERMISSION,
  BLOG_REVIEW_PERMISSION,
  BLOG_TAXONOMY_PERMISSION,
} from '../../../../../src/blog/types.ts';
import { isTemplateId } from '../../../../../src/blog/editor/templates.ts';
import { ContentNoAccess } from '../../../../../src/content/content-no-access.tsx';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { displayZone } from '../../../../../src/shared/format.ts';
import { requireSession } from '../../../../../src/server/session.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata() {
  const t = await getTranslations('blog.editor');
  return { title: t('title') };
}

export default async function BlogPostPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly postId: string }>;
  /** `start`: the template a post just created in the New post dialog started from. */
  readonly searchParams: Promise<{ readonly start?: string | readonly string[] }>;
}) {
  const { postId } = await params;
  const { start } = await searchParams;
  if (!UUID.test(postId)) notFound();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken, marketTimezone, accountId } = gate.session;
  if (!permissionKeys.includes(BLOG_READ_PERMISSION)) {
    return <ContentNoAccess session={gate.session} />;
  }
  const title = t('blog.editor.title');
  return (
    <AdminShell session={gate.session} activeId="blog" title={title}>
      <h1 className="sr-only">{title}</h1>
      <PostEditor
        postId={postId}
        canEdit={permissionKeys.includes(BLOG_EDIT_PERMISSION)}
        canReview={permissionKeys.includes(BLOG_REVIEW_PERMISSION)}
        canUploadMedia={permissionKeys.includes(BLOG_MEDIA_EDIT_PERMISSION)}
        // Today the tag create route needs blog.taxonomy.edit; PR 1.2 opens it to every writer.
        canCreateTag={permissionKeys.includes(BLOG_TAXONOMY_PERMISSION)}
        canPickProducts={permissionKeys.includes('catalog.product.view')}
        canPickStores={permissionKeys.includes('sellers.seller.view')}
        canPickBrands={permissionKeys.includes('catalog.brand.read')}
        accountId={accountId}
        start={isTemplateId(start) ? start : undefined}
        csrfToken={csrfToken}
        zone={displayZone(marketTimezone)}
      />
    </AdminShell>
  );
}
