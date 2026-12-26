'use client';

import { Button, Select, SwitchRow, TextAreaField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useConfirmRemove } from '../../shared/confirm-remove.tsx';
import { useLanguages } from '../sliders/slide-picture.tsx';
import { CountedHelp, RadioCards, type PopupSectionProps } from './popup-fields.tsx';
import { artField, isDecorative, newArtRow, type ArtRow } from './popup-form.ts';
import { PictureSlot, usePictures, type PopupPictureTools } from './popup-picture.tsx';
import { languageName } from './popup-preview-window.tsx';
import { DESCRIPTION_MAX, MAX_ART_LANGUAGES, SIGN_UP_LOOKS } from './popup-types.ts';

/** What a designer is told before the picture is made, one line each. */
const GUIDE = ['sizes', 'text', 'edges', 'phone', 'file', 'never'] as const;

/**
 * How a sign-up form looks and, for the two looks with a picture, its pictures: a tall one beside
 * the form and a wide one above it on phones, in each language of the site (guest sign-up PR 1.4).
 * The form itself is the site's own and never on a picture. The pictures stay in the form while the
 * look is text only, so a change of mind loses nothing before the save.
 */
export function PopupArtFields({
  form,
  baseline,
  errorOf,
  change,
  disabled,
  tools,
}: PopupSectionProps & { readonly disabled: boolean; readonly tools: PopupPictureTools }) {
  const t = useTranslations('content.popups.editor');
  const { slot, status } = usePictures(tools, disabled);
  const removal = useConfirmRemove();
  const { look, art } = form;
  const patchRow = (language: string, patch: Partial<ArtRow>) => (now: typeof form) => ({
    art: now.art.map((row) => (row.language === language ? { ...row, ...patch } : row)),
  });

  const fieldsOf = (row: ArtRow) => {
    const { language } = row;
    const picture = artField(language, 'picture');
    const phone = artField(language, 'phone');
    const description = artField(language, 'description');
    const before = baseline.art.find((each) => each.language === language);
    const decorative = isDecorative(look, row);
    return (
      <>
        <PictureSlot
          {...slot}
          name="art"
          value={row.pictureRef}
          error={errorOf(picture)}
          onChange={(pictureRef) => change(patchRow(language, { pictureRef }), picture)}
        />
        {/* Kept while a form for desktops only still has one, so it can be removed. */}
        {form.devices === 'desktop' && row.phoneRef === '' ? null : (
          <PictureSlot
            {...slot}
            name="art-phone"
            value={row.phoneRef}
            error={errorOf(phone)}
            warning={
              row.pictureRef !== '' && row.phoneRef === ''
                ? t('picture.art-phone.missing')
                : undefined
            }
            onChange={(phoneRef) => change(patchRow(language, { phoneRef }), phone)}
          />
        )}
        {look === 'picture-text' ? (
          <SwitchRow
            label={t('art-decorative')}
            help={t('art-decorative-help')}
            checked={row.decorative}
            changed={row.decorative !== (before?.decorative ?? false)}
            onCheckedChange={(checked) =>
              change(patchRow(language, { decorative: checked }), description)
            }
          />
        ) : null}
        {decorative ? null : (
          <TextAreaField
            label={t('description')}
            rows={3}
            value={row.description}
            error={errorOf(description)}
            help={
              <CountedHelp
                text={t(look === 'designed' ? 'art-description-designed' : 'art-description-help')}
                value={row.description}
                max={DESCRIPTION_MAX}
                warnNumbers="no-offer"
              />
            }
            onChange={(event) =>
              change(patchRow(language, { description: event.target.value }), description)
            }
          />
        )}
      </>
    );
  };

  const [main = newArtRow(), ...others] = art;
  return (
    <>
      <RadioCards
        legend={t('look')}
        value={look}
        options={SIGN_UP_LOOKS.map((value) => ({
          value,
          label: t(`look-option.${value}`),
          help: t(`look-help.${value}`),
        }))}
        onChange={(next) =>
          change(
            { look: next },
            ...art.flatMap(({ language }) => [
              artField(language, 'picture'),
              artField(language, 'phone'),
              artField(language, 'description'),
            ]),
          )
        }
      />
      {look === 'text' ? null : (
        <>
          <details className="rounded-md border border-line p-3">
            <summary className="cursor-pointer text-sm font-medium text-fg">
              {t('art-guide.title')}
            </summary>
            <ul className="m-0 mt-2 flex list-disc flex-col gap-1 ps-5 text-sm text-fg-muted">
              {GUIDE.map((line) => (
                <li key={line}>{t(`art-guide.${line}`)}</li>
              ))}
            </ul>
          </details>
          {fieldsOf(main)}
          <div className="flex min-w-0 flex-col gap-4 rounded-md border border-line p-3">
            <div className="flex flex-col gap-0.5">
              <h3 className="m-0 text-sm font-medium text-fg">{t('art-languages')}</h3>
              <p className="m-0 text-sm text-fg-muted">
                {t(isDecorative(look, main) ? 'art-languages-decorative' : 'art-languages-help')}
              </p>
            </div>
            {others.map((row) => (
              <fieldset
                key={row.language}
                className="m-0 flex min-w-0 flex-col gap-4 border-0 border-t border-solid border-line p-0 pt-3"
              >
                <legend className="float-start mb-1 p-0 text-sm font-semibold text-fg">
                  {languageName(row.language)}
                </legend>
                {fieldsOf(row)}
                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={slot.disabled}
                    onClick={() =>
                      removal.ask({
                        what: {
                          name: t('art-of-language', { language: languageName(row.language) }),
                        },
                        effect: 'publish',
                        onConfirm: () =>
                          change((now) => ({
                            art: now.art.filter(({ language }) => language !== row.language),
                          })),
                      })
                    }
                  >
                    {t('art-language-remove', { language: languageName(row.language) })}
                  </Button>
                </div>
              </fieldset>
            ))}
            {others.length >= MAX_ART_LANGUAGES ? null : (
              <AddLanguage
                taken={others.map(({ language }) => language)}
                disabled={slot.disabled}
                onAdd={(language) =>
                  change((now) => ({
                    art: now.art.some((row) => row.language === language)
                      ? now.art
                      : [...now.art, newArtRow(language)],
                  }))
                }
              />
            )}
          </div>
          {status}
        </>
      )}
      {removal.dialog}
    </>
  );
}

/** A language of the Market that has no pictures here yet; nothing when there is none left. */
function AddLanguage({
  taken,
  disabled,
  onAdd,
}: {
  readonly taken: readonly string[];
  readonly disabled: boolean;
  readonly onAdd: (language: string) => void;
}) {
  const t = useTranslations('content.popups.editor');
  const known = useLanguages();
  const [picked, setPicked] = useState('');
  const free = (known ?? []).filter(({ code }) => !taken.includes(code));
  const next = free.find(({ code }) => code === picked)?.code ?? free[0]?.code;
  if (next === undefined) return null;
  return (
    <div className="flex flex-wrap items-end gap-3 border-t border-line pt-3">
      <div className="min-w-40 flex-1">
        <Select
          label={t('art-language')}
          value={next}
          disabled={disabled}
          options={free.map(({ code, englishName }) => ({ value: code, label: englishName }))}
          onChange={(event) => setPicked(event.target.value)}
        />
      </div>
      <Button type="button" variant="secondary" disabled={disabled} onClick={() => onAdd(next)}>
        {t('art-language-add')}
      </Button>
    </div>
  );
}
