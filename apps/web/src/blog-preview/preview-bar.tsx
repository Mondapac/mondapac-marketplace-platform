import { useTranslations } from 'next-intl';
import { Icon } from '../icons/icon.tsx';
import type { PreviewState } from './preview-model.ts';

/**
 * The strip above a blog post preview (PR 4.5): which version this is, its state, and that links
 * lead to the live site. A status region.
 */
export function PreviewBar({
  state,
  versionNo,
}: {
  readonly state: PreviewState;
  readonly versionNo: number;
}) {
  const t = useTranslations('blog-preview');
  return (
    <div className="page-preview-bar" role="status" aria-label={t('label')}>
      <p className={`ac-note${state === 'live' ? '' : ' ac-warn'}`}>
        <Icon name="info" />
        <span>
          <strong>{t('label')}</strong> · {t('version', { n: versionNo })} · {t(`state.${state}`)}{' '}
          {t('links')}
        </span>
      </p>
    </div>
  );
}
