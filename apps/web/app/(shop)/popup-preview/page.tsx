import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import {
  ForgetPopupPreviewToken,
  PopupPreviewStage,
} from '../../../src/popup/popup-preview-stage.tsx';
import {
  popupPreviewToken,
  previewBackdrop,
  readPopupPreview,
  type PreviewBackdrop,
} from '../../../src/popup/preview-read.ts';
import { popupPreviewLanguage } from '../../../src/popup/preview-path.ts';
import { UUID } from '../../../src/storefront/category-tree.ts';
import HomePage from '../(home)/page.tsx';
import CategoryPage from '../c/[slug]/page.tsx';
import ProductRoute from '../p/[id]/page.tsx';

export const dynamic = 'force-dynamic';

/** Never indexed, whatever the Market's indexing switch says (the proxy also sends the header). */
export const metadata: Metadata = { robots: { index: false, follow: false } };

interface Props {
  readonly searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * The popup preview (popup upgrade design v3 section 5.3, PR 2.3): one popup, saved or not, opened
 * by an admin's Preview window with a one-time token. The token is spent by the read; the popup is
 * then shown at once over a real page of the site, drawn by that page's own route, so what the
 * admin sees is what buyers would get.
 */
export default async function PopupPreviewRoute({ searchParams }: Props = {}) {
  const query = (await searchParams) ?? {};
  const token = popupPreviewToken(query['token']);
  const asked = typeof query['language'] === 'string' ? query['language'] : null;
  const popup = query['popup'];
  const read =
    token === null
      ? ({ kind: 'ended' } as const)
      : await readPopupPreview(
          token,
          asked === null ? undefined : popupPreviewLanguage(asked),
          typeof popup === 'string' && UUID.test(popup) ? popup : undefined,
        );
  if (read.kind !== 'popup') {
    const t = await getTranslations('popup-preview');
    return (
      <article className="state">
        <ForgetPopupPreviewToken />
        <h1>{read.kind === 'ended' ? t('ended-title') : t('label')}</h1>
        <p>{read.kind === 'ended' ? t('ended-body') : t('failed')}</p>
      </article>
    );
  }
  const backdrop = await previewBackdrop(query['page'], query['id']);
  return (
    <>
      <PopupPreviewStage
        popup={read.popup}
        offer={read.offer}
        pageMissing={backdrop.kind === 'home' && backdrop.missing}
      />
      <Backdrop page={backdrop} />
    </>
  );
}

/** The page behind the popup, drawn by its own route as for a buyer who opened it plainly. */
function Backdrop({ page }: { readonly page: PreviewBackdrop }) {
  const plain = Promise.resolve({});
  if (page.kind === 'category') {
    return <CategoryPage params={Promise.resolve({ slug: page.slug })} searchParams={plain} />;
  }
  if (page.kind === 'product') {
    return <ProductRoute params={Promise.resolve({ id: page.segment })} searchParams={plain} />;
  }
  return <HomePage />;
}
