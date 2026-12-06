import { getTranslations } from 'next-intl/server';
import { PREVIEW_EXIT_PATH, type ActivePreview } from './preview-source.ts';

/**
 * The bar of a staff preview (ADR-0057 decision 10; design 5.4): says buyers cannot see what the page
 * shows and has an Exit button, a plain form post to the site's own exit route (no script needed).
 * Rendered only for a preview the API confirmed in this request.
 */
export async function PreviewBar({ preview }: { readonly preview: ActivePreview }) {
  const t = await getTranslations('preview');
  return (
    <div className="preview-bar" role="status" data-testid="language-preview-bar">
      <span className="preview-bar__text">{t('bar')}</span>
      <span className="preview-bar__language" lang="en" dir="ltr">
        {preview.language.toUpperCase()}
      </span>
      <form method="post" action={PREVIEW_EXIT_PATH} className="preview-bar__form">
        <button type="submit" className="preview-bar__exit">
          {t('exit')}
        </button>
      </form>
    </div>
  );
}
