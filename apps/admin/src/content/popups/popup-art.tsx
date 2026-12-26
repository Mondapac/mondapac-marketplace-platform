'use client';

import { Button, Select, SwitchRow, TextAreaField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useConfirmRemove } from '../../shared/confirm-remove.tsx';
import { languageLabel, languageName, partsText } from '../../shared/intl.ts';
import { useLanguageRead } from '../sliders/slide-picture.tsx';
import { CountedHelp, RadioCards, type PopupSectionProps } from './popup-fields.tsx';
import { artField, isDecorative, newArtRow, type ArtRow } from './popup-form.ts';
import { PictureSlot, usePictures, type PopupPictureTools } from './popup-picture.tsx';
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
  const locale = useLocale();
  const { slot, status } = usePictures(tools, disabled);
  const removal = useConfirmRemove();
  const { look, art } = form;
  // The pressed button is gone after a language was added or taken away: the keyboard goes on from
  // the new language, or from the heading (empty).
  const languagesRef = useRef<HTMLDivElement>(null);
  const [goTo, setGoTo] = useState<string | null>(null);
  useEffect(() => {
    if (goTo === null) return;
    languagesRef.current?.querySelector<HTMLElement>(`[data-art-language="${goTo}"]`)?.focus();
    setGoTo(null);
  }, [goTo]);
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
    const name = language === '' ? undefined : languageName(language, locale);
    const named = (text: string) =>
      name === undefined ? text : partsText([text, name], locale, ', ');
    return (
      <>
        <PictureSlot
          {...slot}
          name="art"
          language={name}
          value={row.pictureRef}
          error={errorOf(picture)}
          onChange={(pictureRef) => change(patchRow(language, { pictureRef }), picture)}
        />
        {/* Kept while a form for desktops only still has one, so it can be removed. */}
        {form.devices === 'desktop' && row.phoneRef === '' ? null : (
          <PictureSlot
            {...slot}
            name="art-phone"
            language={name}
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
            label={named(t('art-decorative'))}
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
            label={named(t('description'))}
            rows={3}
            value={row.description}
            error={errorOf(description)}
            help={
              <CountedHelp
                text={t(look === 'designed' ? 'art-description-designed' : 'art-description-help')}
                value={row.description}
                max={DESCRIPTION_MAX}
                warnNumbers={form.offer === null ? 'sign-up' : 'picture-offer'}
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
              <li>{t(`art-guide.${form.offer === null ? 'amounts' : 'amounts-offer'}`)}</li>
            </ul>
          </details>
          <h3 className="m-0 text-sm font-semibold text-fg">{t('art-main')}</h3>
          {fieldsOf(main)}
          <div
            ref={languagesRef}
            className="flex min-w-0 flex-col gap-4 rounded-md border border-line p-3"
          >
            <div className="flex flex-col gap-0.5">
              <h3
                tabIndex={-1}
                data-art-language=""
                className="m-0 text-sm font-semibold text-fg outline-none"
              >
                {t('art-languages')}
              </h3>
              <p className="m-0 text-sm text-fg-muted">
                {t(isDecorative(look, main) ? 'art-languages-decorative' : 'art-languages-help')}
              </p>
            </div>
            {others.map((row) => (
              <fieldset
                key={row.language}
                tabIndex={-1}
                data-art-language={row.language}
                className="m-0 flex min-w-0 flex-col gap-4 border-0 border-t border-solid border-line p-0 pt-3 outline-none"
              >
                <legend className="float-start mb-1 p-0 text-sm font-semibold text-fg">
                  {languageName(row.language, locale)}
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
                          name: t('art-of-language', {
                            language: languageName(row.language, locale),
                          }),
                        },
                        effect: 'publish',
                        onConfirm: () => {
                          change((now) => ({
                            art: now.art.filter(({ language }) => language !== row.language),
                          }));
                          setGoTo('');
                        },
                      })
                    }
                  >
                    {t('art-language-remove', { language: languageName(row.language, locale) })}
                  </Button>
                </div>
              </fieldset>
            ))}
            {others.length >= MAX_ART_LANGUAGES ? null : (
              <AddLanguage
                taken={others.map(({ language }) => language)}
                disabled={slot.disabled}
                onAdd={(language) => {
                  change((now) => ({
                    art: now.art.some((row) => row.language === language)
                      ? now.art
                      : [...now.art, newArtRow(language)],
                  }));
                  setGoTo(language);
                }}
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

/** A language of the Market that has no pictures here yet; nothing when there is none left, and why when
 * they cannot be read. */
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
  const locale = useLocale();
  const { languages: known, failed } = useLanguageRead();
  const [picked, setPicked] = useState('');
  const free = (known ?? []).filter(({ code }) => !taken.includes(code));
  const next = free.find(({ code }) => code === picked)?.code ?? free[0]?.code;
  if (failed) {
    return <p className="m-0 text-sm text-fg-muted">{t('art-languages-unknown')}</p>;
  }
  if (next === undefined) return null;
  return (
    <div className="flex flex-wrap items-end gap-3 border-t border-line pt-3">
      <div className="min-w-40 flex-1">
        <Select
          label={t('art-language')}
          value={next}
          disabled={disabled}
          options={free.map((language) => ({
            value: language.code,
            label: languageLabel(language, locale),
          }))}
          onChange={(event) => setPicked(event.target.value)}
        />
      </div>
      <Button type="button" variant="secondary" disabled={disabled} onClick={() => onAdd(next)}>
        {t('art-language-add')}
      </Button>
    </div>
  );
}
