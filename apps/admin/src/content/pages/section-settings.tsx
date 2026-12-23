'use client';

import { Icon, SegmentedControl, TextField, type SegmentedOption } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useState, type ReactNode } from 'react';
import {
  BACKGROUNDS,
  ON_PHONES,
  PRESETS,
  SHOW_ON,
  SPACINGS,
  TITLE_MAX,
  WIDTHS,
  isInternalPath,
  type LayoutRules,
  type Preset,
  type Section,
} from './layout-types.ts';
import { LayoutGlyph } from './layout-glyph.tsx';

/**
 * The settings of one section: layout, width, background, spacing, title and "See all", where it
 * shows and how it reads on phones. Each choice is saved to the draft at once; the two text fields
 * save when the editor leaves them. While a save runs the choices ignore a press and the fields are
 * read-only; nothing is disabled, so focus stays where it is.
 */
export function SectionSettings({
  section,
  rules,
  busy,
  blocked,
  swipeOk,
  onPreset,
  onPatch,
}: {
  readonly section: Section;
  readonly rules: LayoutRules;
  readonly busy: boolean;
  /** The module that stops a layout choice (it would not fit), by preset. */
  readonly blocked: (preset: Preset) => string | null;
  /** A swipe row is only for banners (tiles in a later release): every module of the section is one. */
  readonly swipeOk: boolean;
  readonly onPreset: (preset: Preset) => void;
  readonly onPatch: (patch: Partial<Omit<Section, 'id' | 'columns'>>) => void;
}) {
  const t = useTranslations('content.pages.editor.layout');
  const [title, setTitle] = useState(section.title ?? '');
  const [path, setPath] = useState(section.seeAll?.path ?? '');
  useEffect(() => setTitle(section.title ?? ''), [section.title]);
  useEffect(() => setPath(section.seeAll?.path ?? ''), [section.seeAll]);
  const pathError =
    path.trim() !== '' && !isInternalPath(path.trim()) ? t('see-all-invalid') : undefined;

  const row = <K extends string>(
    legend: string,
    value: K,
    options: readonly SegmentedOption[],
    onChange: (value: K) => void,
    note?: string,
  ) => (
    <Field legend={legend}>
      <SegmentedControl
        label={legend}
        value={value}
        options={options}
        className="flex w-full"
        touch
        {...(note === undefined ? {} : { note })}
        onChange={(next) => {
          if (!busy && next !== value) onChange(next as K);
        }}
      />
    </Field>
  );
  const plain = <K extends string>(prefix: string, keys: readonly K[]) =>
    keys.map((key) => ({ value: key, label: t(`${prefix}.${key}` as never) }));
  const oneColumn = section.preset === 'one';

  return (
    <div className="flex flex-col gap-4">
      <LayoutCards preset={section.preset} busy={busy} blocked={blocked} onPreset={onPreset} />
      {row(
        t('width-legend'),
        section.width,
        plain(
          'width',
          WIDTHS.filter((key) => rules.widths.includes(key)),
        ).map((option) =>
          option.value === 'narrow' && !oneColumn
            ? { ...option, disabled: true, reason: t('narrow-needs-one-column') }
            : option,
        ),
        (width) => onPatch({ width }),
      )}
      {row(t('background-legend'), section.background, plain('background', BACKGROUNDS), (value) =>
        onPatch({ background: value }),
      )}
      {row(t('spacing-legend'), section.spacing, plain('spacing', SPACINGS), (spacing) =>
        onPatch({ spacing }),
      )}
      <TextField
        label={t('title-label')}
        optionalLabel={t('optional')}
        value={title}
        maxLength={TITLE_MAX}
        readOnly={busy}
        onChange={(event) => setTitle(event.target.value)}
        onBlur={() => {
          const next = title.trim() === '' ? null : title.trim();
          if (next !== section.title) {
            onPatch(next === null ? { title: null, seeAll: null } : { title: next });
          }
        }}
      />
      <TextField
        label={t('see-all-label')}
        optionalLabel={t('optional')}
        help={section.title === null ? t('see-all-needs-title') : t('see-all-help')}
        value={path}
        error={pathError}
        disabled={section.title === null}
        readOnly={busy}
        onChange={(event) => setPath(event.target.value)}
        onBlur={() => {
          const next = path.trim();
          if (pathError !== undefined) return;
          if (next === '' && section.seeAll !== null) onPatch({ seeAll: null });
          else if (next !== '' && next !== section.seeAll?.path)
            onPatch({ seeAll: { path: next } });
        }}
      />
      {row(t('show-on-legend'), section.showOn, plain('show-on', SHOW_ON), (showOn) =>
        onPatch({ showOn }),
      )}
      {row(
        t('on-phones-legend'),
        section.onPhones,
        plain('on-phones', ON_PHONES).map((option) => {
          if (option.value === 'swipe' && !swipeOk) {
            return { ...option, disabled: true, reason: t('swipe-needs-banners') };
          }
          if (option.value === 'two-per-row' && oneColumn) {
            return { ...option, disabled: true, reason: t('two-per-row-needs-columns') };
          }
          return option;
        }),
        (onPhones) => onPatch({ onPhones }),
        t('stack-note'),
      )}
    </div>
  );
}

function Field({ legend, children }: { readonly legend: string; readonly children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span aria-hidden="true" className="text-sm font-medium text-fg">
        {legend}
      </span>
      {children}
    </div>
  );
}

/** The layouts as picture cards (a radio group); a blocked one says which module would not fit. */
function LayoutCards({
  preset: chosen,
  busy,
  blocked,
  onPreset,
}: {
  readonly preset: Preset;
  readonly busy: boolean;
  readonly blocked: (preset: Preset) => string | null;
  readonly onPreset: (preset: Preset) => void;
}) {
  const t = useTranslations('content.pages.editor.layout');
  const id = useId();
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="mb-1 p-0 text-sm font-medium text-fg">{t('preset-legend')}</legend>
      <div className="grid grid-cols-2 gap-2">
        {PRESETS.map((preset) => {
          const stop = blocked(preset);
          const on = preset === chosen;
          const nameId = `${id}-${preset}`;
          const whyId = `${nameId}-why`;
          return (
            <label
              key={preset}
              className={`flex min-h-16 min-w-0 items-start gap-2 rounded-md border p-2 text-xs has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus ${
                on
                  ? 'border-accent bg-selected font-medium text-link ring-1 ring-accent'
                  : stop === null
                    ? 'cursor-pointer border-line bg-surface text-fg hover:bg-muted'
                    : 'cursor-not-allowed border-dashed border-line bg-muted/60 text-fg-secondary'
              }`}
            >
              <input
                type="radio"
                className="sr-only"
                name={`preset-${id}`}
                checked={on}
                aria-labelledby={nameId}
                aria-describedby={stop === null ? undefined : whyId}
                aria-disabled={stop !== null || undefined}
                onChange={() => {
                  if (!busy && stop === null) onPreset(preset);
                }}
              />
              <LayoutGlyph
                preset={preset}
                className={`h-5 w-9 ${stop === null || on ? '' : 'opacity-50'}`}
              />
              <span className="min-w-0 flex-1">
                <span
                  id={nameId}
                  className={`block break-words ${stop === null || on ? '' : 'text-fg-muted'}`}
                >
                  {t(`preset.${preset}`)}
                </span>
                {stop === null ? null : (
                  <span id={whyId} className="mt-0.5 block break-words font-normal">
                    {t('preset-blocked', { module: stop })}
                  </span>
                )}
              </span>
              {stop === null || on ? null : <Icon name="lock" className="shrink-0 text-icon" />}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
