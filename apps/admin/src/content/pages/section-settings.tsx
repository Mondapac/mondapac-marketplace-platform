'use client';

import { RadioGroup, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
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

/**
 * The settings of one section: layout, width, background, spacing, title and "See all", where it
 * shows and how it reads on phones, and its on/off switch. Each choice is saved to the draft at
 * once; the two text fields save when the editor leaves them.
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

  const options = <K extends string>(
    prefix: string,
    keys: readonly K[],
    skip?: (k: K) => boolean,
  ) =>
    keys.map((key) => ({
      value: key,
      label: t(`${prefix}.${key}` as never),
      ...(skip?.(key) === true ? { disabled: true } : {}),
    }));

  return (
    <div className="grid gap-4 rounded-md border border-line bg-muted/40 p-3 sm:grid-cols-2">
      <RadioGroup
        legend={t('preset-legend')}
        name={`preset-${section.id}`}
        value={section.preset}
        disabled={busy}
        options={PRESETS.map((preset) => {
          const stop = blocked(preset);
          return {
            value: preset,
            label: t(`preset.${preset}`),
            ...(stop === null
              ? {}
              : { disabled: true, help: t('preset-blocked', { module: stop }) }),
          };
        })}
        onChange={(value) => onPreset(value as Preset)}
      />
      <div className="flex flex-col gap-4">
        <RadioGroup
          legend={t('width-legend')}
          name={`width-${section.id}`}
          value={section.width}
          disabled={busy}
          options={options(
            'width',
            WIDTHS,
            (k) => k === 'narrow' && section.preset !== 'one',
          ).filter((o) => rules.widths.includes(o.value))}
          onChange={(value) => onPatch({ width: value as Section['width'] })}
        />
        <RadioGroup
          legend={t('background-legend')}
          name={`background-${section.id}`}
          value={section.background}
          disabled={busy}
          options={options('background', BACKGROUNDS)}
          onChange={(value) => onPatch({ background: value as Section['background'] })}
        />
        <RadioGroup
          legend={t('spacing-legend')}
          name={`spacing-${section.id}`}
          value={section.spacing}
          disabled={busy}
          options={options('spacing', SPACINGS)}
          onChange={(value) => onPatch({ spacing: value as Section['spacing'] })}
        />
      </div>
      <div className="flex flex-col gap-4">
        <TextField
          label={t('title-label')}
          optionalLabel={t('optional')}
          value={title}
          maxLength={TITLE_MAX}
          disabled={busy}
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
          disabled={busy || section.title === null}
          onChange={(event) => setPath(event.target.value)}
          onBlur={() => {
            const next = path.trim();
            if (pathError !== undefined) return;
            if (next === '' && section.seeAll !== null) onPatch({ seeAll: null });
            else if (next !== '' && next !== section.seeAll?.path)
              onPatch({ seeAll: { path: next } });
          }}
        />
      </div>
      <div className="flex flex-col gap-4">
        <RadioGroup
          legend={t('show-on-legend')}
          name={`show-on-${section.id}`}
          value={section.showOn}
          disabled={busy}
          options={options('show-on', SHOW_ON)}
          onChange={(value) => onPatch({ showOn: value as Section['showOn'] })}
        />
        <RadioGroup
          legend={t('on-phones-legend')}
          name={`on-phones-${section.id}`}
          value={section.onPhones}
          disabled={busy}
          options={ON_PHONES.map((key) => ({
            value: key,
            label: t(`on-phones.${key}`),
            ...(key === 'swipe' && !swipeOk
              ? { disabled: true, help: t('swipe-needs-banners') }
              : {}),
            ...(key === 'two-per-row' && section.preset === 'one' ? { disabled: true } : {}),
          }))}
          onChange={(value) => onPatch({ onPhones: value as Section['onPhones'] })}
        />
      </div>
    </div>
  );
}
