'use client';

import { CheckboxRow, SettingRow, SettingSwitch, SettingsSection } from '@mondapac/ui';
import { PLATFORM_LANGUAGES, platformLanguage } from '@mondapac/ui/languages';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { LANGUAGES_HREF } from '../languages/types.ts';
import { languageLabel, listText, partsText } from '../shared/intl.ts';
import { samePickerLanguages, type LookDraft } from './look-form.ts';
import type { LookAnswer } from './look-types.ts';

const P = 'appearance-settings.store-header';

/** "Persian": a language as the panel names it; a code the platform does not know shows as it is. */
export const pickerLanguageName = (code: string, locale: string): string => {
  const language = platformLanguage(code);
  return language === null ? code : languageLabel(language, locale);
};

/** "Persian · فارسی": the name on a row, with the language's own name when it differs. */
function rowName(code: string, locale: string): string {
  const language = platformLanguage(code);
  if (language === null) return code;
  const name = languageLabel(language, locale);
  return language.nativeName === name ? name : partsText([name, language.nativeName], locale);
}

/**
 * The Store header card (translation plan 3.2): whether the buyer site's header has a language
 * picker, and which of the published languages it lists. The site's default language is always in
 * the list and cannot be unticked. A language that is turned off after it was ticked keeps its
 * tick: it leaves the picker by itself and comes back when it is published again. The API checks
 * that a newly ticked language is published.
 */
export function StoreHeaderCard({
  saved,
  draft,
  setDraft,
  canManage,
}: {
  readonly saved: LookAnswer;
  readonly draft: LookDraft;
  readonly setDraft: (patch: (d: LookDraft) => LookDraft) => void;
  readonly canManage: boolean;
}) {
  const locale = useLocale();
  const t = useTranslations(P);
  const on = draft.languagePicker;
  const ticked = new Set(draft.pickerLanguages);
  // The site's default language comes first in the API's list. Unreadable: only the saved ticks show.
  const [fallback, ...published] = saved.siteLanguages ?? [];
  const listed = saved.siteLanguages === null ? saved.pickerLanguages : published;
  const resting =
    saved.siteLanguages === null
      ? []
      : draft.pickerLanguages.filter((code) => !saved.siteLanguages!.includes(code));
  const unpublished =
    saved.siteLanguages === null
      ? []
      : PLATFORM_LANGUAGES.filter(
          (l) => !saved.siteLanguages!.includes(l.code) && !ticked.has(l.code),
        ).map((l) => languageLabel(l, locale));

  const toggle = (code: string) =>
    setDraft((d) => ({
      ...d,
      pickerLanguages: d.pickerLanguages.includes(code)
        ? d.pickerLanguages.filter((c) => c !== code)
        : [...d.pickerLanguages, code],
    }));

  const note =
    saved.siteLanguages === null
      ? 'languages.unreadable'
      : !on
        ? 'languages.off'
        : published.length === 0
          ? 'languages.none-published'
          : published.some((code) => ticked.has(code))
            ? null
            : 'languages.needs-one';

  return (
    <SettingsSection title={t('title')} description={t('intro')}>
      <SettingRow
        settingId="languagePicker"
        label={t('picker.label')}
        help={t('picker.help')}
        changed={on !== saved.languagePicker}
        disabled={!canManage}
      >
        <SettingSwitch
          name="languagePicker"
          onText={t('picker.on')}
          offText={t('picker.off')}
          checked={on}
          onCheckedChange={(languagePicker) => setDraft((d) => ({ ...d, languagePicker }))}
        />
      </SettingRow>
      <SettingRow
        settingId="pickerLanguages"
        label={t('languages.label')}
        help={t('languages.help')}
        group
        changed={!samePickerLanguages(draft.pickerLanguages, saved.pickerLanguages)}
        disabled={!canManage || !on}
      >
        <div className="flex flex-col gap-2.5 max-lg:gap-0">
          {fallback === undefined ? null : (
            <CheckboxRow
              label={rowName(fallback, locale)}
              help={t('languages.always')}
              checked
              disabled
              readOnly
            />
          )}
          {listed.map((code) => (
            <CheckboxRow
              key={code}
              touch
              label={rowName(code, locale)}
              disabled={!canManage || !on}
              checked={ticked.has(code)}
              onChange={() => toggle(code)}
            />
          ))}
          {/* Always there, so a screen reader hears the text when it changes. */}
          <p role="status" className="text-sm text-fg-secondary empty:hidden">
            {note === null ? null : t(note)}
          </p>
          {resting.length === 0 ? null : (
            <p className="text-sm text-fg-muted">
              {t('languages.resting', {
                languages: listText(
                  resting.map((code) => pickerLanguageName(code, locale)),
                  locale,
                ),
              })}
            </p>
          )}
          {unpublished.length === 0 && note !== 'languages.unreadable' ? null : (
            <p className="text-sm text-fg-muted">
              {unpublished.length === 0
                ? null
                : `${t('languages.unpublished', { languages: listText(unpublished, locale) })} `}
              <Link className="text-accent underline" href={LANGUAGES_HREF}>
                {t('languages.open')}
              </Link>
            </p>
          )}
        </div>
      </SettingRow>
    </SettingsSection>
  );
}
