'use client';

import { SettingsSection } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { palettesOf } from './colours-card.tsx';
import type { LookDraft } from './look-form.ts';
import { RADII, textScaleOf, WHITE, type LookAnswer } from './look-types.ts';

const P = 'appearance-settings.look-preview';

/**
 * A live sample of the buyer site with the draft: header, a button, a product card with price and
 * an offer label, in the shop palette, corners and text size now in the form. It is a picture of the
 * settings, drawn with the same colour roles the buyer site uses; it is always light, as the site is.
 */
export function LookPreview({
  saved,
  draft,
}: {
  readonly saved: LookAnswer;
  readonly draft: LookDraft;
}) {
  const t = useTranslations(P);
  const palette =
    palettesOf(saved, draft).find((p) => p.code === draft.defaultPalette) ??
    palettesOf(saved, draft)[0]!;
  const c = palette.colors;
  const radius = RADII[draft.corners];
  const scale = textScaleOf(draft.textSize);
  return (
    <SettingsSection title={t('title')} description={t('intro', { name: palette.name })}>
      <div className="px-5 py-4">
        <div
          data-testid="look-preview"
          dir="ltr"
          className="overflow-hidden border"
          style={{
            borderColor: c.tint,
            borderRadius: radius.hero,
            backgroundColor: WHITE,
            color: c.text,
            fontSize: `${16 * scale}px`,
          }}
        >
          <div
            className="flex items-center justify-between gap-3 px-4 py-3"
            style={{ backgroundColor: c.tint }}
          >
            <strong style={{ color: c.primary }}>Mondapac</strong>
            <span
              className="rounded-full px-3 py-1"
              style={{ backgroundColor: c.primary, color: WHITE, fontSize: '0.85em' }}
            >
              {t('sign-in')}
            </span>
          </div>
          <div className="flex flex-wrap gap-4 p-4">
            <div
              className="w-56 max-w-full border p-3"
              style={{ borderColor: c.tint, borderRadius: radius.card }}
            >
              <div
                className="h-24"
                style={{ backgroundColor: c.tint, borderRadius: radius.tile }}
              />
              <p className="mt-2 font-semibold">{t('product')}</p>
              <p className="flex items-center gap-2">
                <span className="font-semibold" style={{ color: c.secondary }}>
                  $24.90
                </span>
                <span
                  className="rounded-full px-2 py-0.5"
                  style={{
                    backgroundColor: c.highlight,
                    color: c.onAccent === 'white' ? WHITE : c.text,
                    fontSize: '0.75em',
                  }}
                >
                  {t('offer')}
                </span>
              </p>
              <p style={{ color: c.muted, fontSize: '0.85em' }}>{t('muted')}</p>
              <span
                className="mt-2 inline-block rounded-full px-4 py-1.5"
                style={{ backgroundColor: c.primary, color: WHITE }}
              >
                {t('add')}
              </span>
            </div>
          </div>
        </div>
      </div>
    </SettingsSection>
  );
}
