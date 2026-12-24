import { getTranslations } from 'next-intl/server';
import { Icon } from '../icons/icon.tsx';
import type { PlanNote } from '../storefront/plan-source.ts';
import type { PreviewNote, PreviewSliderNote } from './preview-source.ts';

/**
 * The strip at the top of a page preview (page editor PR 1.1): which version this is, that links
 * lead to the live site, and the page's showcases and sliders buyers do not see now. A status region, so a
 * screen reader hears it once the frame loads.
 */
export async function PreviewBar({
  version,
  notes,
  sliderNotes = [],
  planNotes = [],
}: {
  readonly version: 'draft' | 'published' | 'earlier';
  readonly notes: readonly PreviewNote[];
  readonly sliderNotes?: readonly PreviewSliderNote[];
  readonly planNotes?: readonly PlanNote[];
}) {
  const t = await getTranslations('page-preview');
  const drafts = notes.filter((note) => note.shown).length;
  const hidden = notes.filter((note) => !note.shown);
  const draftSliders = sliderNotes.filter((note) => note.shown && note.status === 'draft').length;
  // The slider whose editor opened the preview, drawn with what buyers do not get.
  const chosen = sliderNotes.filter((note) => note.shown && note.status !== 'draft');
  const hiddenSliders = sliderNotes.filter((note) => !note.shown);
  return (
    <div className="page-preview-bar" role="status" aria-label={t('label')}>
      <p className={`ac-note${version === 'draft' ? ' ac-warn' : ''}`}>
        <Icon name="info" />
        <span>
          <strong>{t('label')}</strong> ·{' '}
          {t(version === 'published' && chosen.length > 0 ? 'published-with-slider' : version)}{' '}
          {t('links')}
        </span>
      </p>
      {drafts === 0 ? null : (
        <p className="ac-note">
          <Icon name="info" />
          <span>{t('draft-showcases', { count: drafts })}</span>
        </p>
      )}
      {hidden.map((note) => (
        <p key={note.id} className="ac-note">
          <Icon name="info" />
          <span>
            {t('hidden-showcase', {
              name: note.name,
              status: t(`status.${note.status === 'draft' ? 'scheduled' : note.status}`),
            })}
          </span>
        </p>
      ))}
      {draftSliders === 0 ? null : (
        <p className="ac-note">
          <Icon name="info" />
          <span>{t('draft-sliders', { count: draftSliders })}</span>
        </p>
      )}
      {chosen.map((note) => (
        <p key={note.id} className="ac-note ac-warn">
          <Icon name="info" />
          <span>
            {t(note.status === 'paused' ? 'paused-slider' : 'changed-slider', { name: note.name })}
          </span>
        </p>
      ))}
      {hiddenSliders.map((note) => (
        <p key={note.id} className="ac-note">
          <Icon name="info" />
          <span>
            {note.status === 'nothing' || note.status === 'changes'
              ? t('nothing-slider', { name: note.name })
              : t('hidden-slider', {
                  name: note.name,
                  status: t(`slider-status.${note.status}`),
                })}
          </span>
        </p>
      ))}
      {planNotes.map((note) => (
        <p key={note} className="ac-note">
          <Icon name="info" />
          <span>{t(`plans.${note}`)}</span>
        </p>
      ))}
    </div>
  );
}
