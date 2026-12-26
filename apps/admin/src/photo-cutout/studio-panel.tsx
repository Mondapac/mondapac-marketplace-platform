'use client';

import { Banner, Button, RadioGroup, SettingsSection, TextField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { usePanelFormat } from '../shared/use-panel-format.ts';
import { useId, useState } from 'react';
import { callApi } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import {
  BACKGROUND_PRESETS,
  PHOTO_STUDIO_SETTINGS_PATH,
  STUDIO_FILL_MAX,
  STUDIO_FILL_MIN,
  STUDIO_STRENGTH_MAX,
  STUDIO_STRENGTH_MIN,
  hexOf,
  studioSettingsOf,
  wholeOf,
  type StudioSettings,
} from './studio-settings.ts';

type Field = 'background' | 'fill' | 'shadow' | 'retouch';
type Problem = 'conflict' | 'denied' | 'unknown';

/** The three sample products of the preview: simple shapes, no real brand or photo. */
const SAMPLES = ['jar', 'bottle', 'box'] as const;
type Sample = (typeof SAMPLES)[number];

/** Width and height of each sample in its own units (the preview scales it to the fill). */
const SHAPE: Readonly<Record<Sample, { readonly w: number; readonly h: number }>> = {
  jar: { w: 60, h: 70 },
  bottle: { w: 30, h: 90 },
  box: { w: 80, h: 56 },
};

function SampleShape({ sample }: { readonly sample: Sample }) {
  // Token colours (ADR-0033): the samples stand in for any product; only the layout matters.
  if (sample === 'jar') {
    return (
      <>
        <rect x="8" y="0" width="44" height="12" rx="3" className="fill-chart-cat-4" />
        <rect x="0" y="10" width="60" height="60" rx="10" className="fill-chart-cat-5" />
        <rect x="6" y="28" width="48" height="24" rx="2" className="fill-on-accent" />
      </>
    );
  }
  if (sample === 'bottle') {
    return (
      <>
        <rect x="11" y="0" width="8" height="14" rx="2" className="fill-chart-cat-4" />
        <path
          d="M11 14 h8 l9 18 v54 a4 4 0 0 1 -4 4 h-18 a4 4 0 0 1 -4 -4 v-54 z"
          className="fill-chart-cat-2"
        />
        <rect x="4" y="46" width="22" height="22" rx="1" className="fill-on-accent" />
      </>
    );
  }
  return (
    <>
      <rect x="0" y="0" width="80" height="56" rx="3" className="fill-chart-cat-3" />
      <rect x="10" y="14" width="60" height="28" rx="2" className="fill-on-accent" />
    </>
  );
}

/**
 * One square of the preview: the background colour, the sample scaled so its longer side fills
 * `fill` percent of the square (centred, as the studio lays a photo out) and a soft contact shadow
 * under it whose strength follows the setting. Retouch is not shown: it corrects the photo's own
 * light and colour, which a drawn sample does not have.
 */
function PreviewTile({
  sample,
  backgroundHex,
  fill,
  shadow,
  label,
}: {
  readonly sample: Sample;
  readonly backgroundHex: string;
  readonly fill: number;
  readonly shadow: number;
  readonly label: string;
}) {
  const blur = useId().replace(/:/g, '');
  const { w, h } = SHAPE[sample];
  const scale = fill / Math.max(w, h);
  const width = w * scale;
  const height = h * scale;
  const x = (100 - width) / 2;
  const y = (100 - height) / 2;
  return (
    <figure className="flex flex-col items-center gap-1">
      <svg
        viewBox="0 0 100 100"
        role="img"
        aria-label={label}
        className="h-auto w-full max-w-40 rounded-md border border-line"
      >
        <defs>
          <filter id={blur} x="-50%" y="-200%" width="200%" height="500%">
            <feGaussianBlur stdDeviation="1.8" />
          </filter>
        </defs>
        <rect width="100" height="100" fill={backgroundHex} />
        {shadow > 0 ? (
          <ellipse
            cx="50"
            cy={y + height}
            rx={width * 0.45}
            ry={Math.max(1.2, height * 0.04)}
            className="fill-scrim"
            opacity={shadow / 100}
            filter={`url(#${blur})`}
          />
        ) : null}
        <g transform={`translate(${x} ${y}) scale(${scale})`}>
          <SampleShape sample={sample} />
        </g>
      </svg>
      <figcaption className="text-xs text-fg-muted">{label}</figcaption>
    </figure>
  );
}

/**
 * Settings › Catalogue › Photo studio › Studio (photo studio phase 3a): the Market's studio on or
 * off and how a studio photo looks (background, fill, shadow, retouch), with a live preview on
 * three drawn samples. Saving asks for a fresh two-step code, except switching the studio off
 * alone. A change applies to photos uploaded from then on; photos already done keep their look
 * until they are processed again (Re-process all comes in a later step).
 */
export function StudioPanel({
  initial,
  csrfToken,
  zone,
}: {
  readonly initial: StudioSettings;
  readonly csrfToken: string;
  readonly zone: string;
}) {
  const t = useTranslations('photo-cutout.studio');
  const format = usePanelFormat();
  const guarded = useGuardedCall();
  const [state, setState] = useState(initial);
  const [enabled, setEnabled] = useState(initial.enabled);
  const [background, setBackground] = useState(initial.backgroundHex);
  const [fill, setFill] = useState(String(initial.fillPercent));
  const [shadow, setShadow] = useState(String(initial.shadowStrength));
  const [retouch, setRetouch] = useState(String(initial.retouchStrength));
  const [mark, setMark] = useState(initial.invisibleMark);
  const [invalid, setInvalid] = useState<ReadonlySet<Field>>(new Set());
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);

  const parsed = {
    backgroundHex: hexOf(background),
    fillPercent: wholeOf(fill, STUDIO_FILL_MIN, STUDIO_FILL_MAX),
    shadowStrength: wholeOf(shadow, STUDIO_STRENGTH_MIN, STUDIO_STRENGTH_MAX),
    retouchStrength: wholeOf(retouch, STUDIO_STRENGTH_MIN, STUDIO_STRENGTH_MAX),
  };
  const dirty =
    enabled !== state.enabled ||
    parsed.backgroundHex !== state.backgroundHex ||
    parsed.fillPercent !== state.fillPercent ||
    parsed.shadowStrength !== state.shadowStrength ||
    parsed.retouchStrength !== state.retouchStrength ||
    mark !== state.invisibleMark;
  const when =
    state.changedAt === null
      ? null
      : format.dateTime(new Date(state.changedAt), {
          dateStyle: 'medium',
          timeStyle: 'short',
          timeZone: zone,
        });
  // The preview follows what is typed, falling back to the saved value while a field is invalid.
  const preview = {
    backgroundHex: parsed.backgroundHex ?? state.backgroundHex,
    fill: parsed.fillPercent ?? state.fillPercent,
    shadow: parsed.shadowStrength ?? state.shadowStrength,
  };

  function showState(next: StudioSettings) {
    setState(next);
    setEnabled(next.enabled);
    setBackground(next.backgroundHex);
    setFill(String(next.fillPercent));
    setShadow(String(next.shadowStrength));
    setRetouch(String(next.retouchStrength));
    setMark(next.invisibleMark);
  }

  async function reload() {
    const fresh = await callApi<unknown>('GET', PHOTO_STUDIO_SETTINGS_PATH);
    const read = fresh.ok ? studioSettingsOf(fresh.body) : null;
    if (read !== null) showState(read);
  }

  function clear(field: Field) {
    if (!invalid.has(field)) return;
    const next = new Set(invalid);
    next.delete(field);
    setInvalid(next);
  }

  async function save() {
    const wrong = new Set<Field>();
    if (parsed.backgroundHex === null) wrong.add('background');
    if (parsed.fillPercent === null) wrong.add('fill');
    if (parsed.shadowStrength === null) wrong.add('shadow');
    if (parsed.retouchStrength === null) wrong.add('retouch');
    setInvalid(wrong);
    if (wrong.size > 0) return;
    setBusy(true);
    setProblem(null);
    const answer = await guarded<unknown>(
      'PUT',
      PHOTO_STUDIO_SETTINGS_PATH,
      { enabled, ...parsed, invisibleMark: mark, expectedVersion: state.version },
      csrfToken,
    );
    setBusy(false);
    if (answer.ok) {
      const next = studioSettingsOf(answer.body);
      if (next === null) await reload();
      else showState(next);
      toast.success(enabled ? t('saved') : t('saved-off'));
      return;
    }
    if (isStepUpCancelled(answer)) return;
    if (answer.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    if (answer.failure.code === 'conflict.stale') {
      await reload();
      setProblem('conflict');
    } else if (answer.failure.code === 'access.denied') setProblem('denied');
    else setProblem('unknown');
  }

  const swatch = parsed.backgroundHex ?? state.backgroundHex;
  return (
    <SettingsSection title={t('section')} description={t('intro')}>
      <div className="flex flex-col gap-5 px-5 py-4">
        <Banner
          tone={state.enabled ? 'success' : 'info'}
          title={state.enabled ? t('state-on') : t('state-off')}
        >
          <p>{state.enabled ? t('on-body') : t('off-body')}</p>
          {when !== null ? <p className="mt-1">{t('last-at', { when })}</p> : null}
        </Banner>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="flex flex-col gap-4">
            <RadioGroup
              legend={t('enabled-legend')}
              name="studio-enabled"
              value={enabled ? 'on' : 'off'}
              disabled={busy}
              onChange={(value) => setEnabled(value === 'on')}
              options={[
                { value: 'on', label: t('enabled-on'), help: t('enabled-on-help') },
                { value: 'off', label: t('enabled-off'), help: t('enabled-off-help') },
              ]}
            />
            <div className="flex flex-col gap-2">
              <div className="max-w-xs">
                <TextField
                  label={t('background-label')}
                  help={t('background-help')}
                  error={invalid.has('background') ? t('background-invalid') : undefined}
                  value={background}
                  disabled={busy}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(event) => {
                    setBackground(event.target.value);
                    clear('background');
                  }}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  aria-hidden="true"
                  className="size-9 shrink-0 rounded-md border border-line-control"
                  style={{ backgroundColor: swatch }}
                />
                {BACKGROUND_PRESETS.map((preset) => (
                  <Button
                    key={preset.key}
                    variant="secondary"
                    disabled={busy}
                    aria-pressed={parsed.backgroundHex === hexOf(preset.rgb)}
                    onClick={() => {
                      setBackground(hexOf(preset.rgb) ?? state.backgroundHex);
                      clear('background');
                    }}
                  >
                    {t(`preset.${preset.key}`)}
                  </Button>
                ))}
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <TextField
                label={t('fill-label')}
                help={t('fill-help', { min: STUDIO_FILL_MIN, max: STUDIO_FILL_MAX })}
                error={invalid.has('fill') ? t('number-invalid') : undefined}
                inputMode="numeric"
                value={fill}
                disabled={busy}
                onChange={(event) => {
                  setFill(event.target.value);
                  clear('fill');
                }}
              />
              <TextField
                label={t('shadow-label')}
                help={t('strength-help')}
                error={invalid.has('shadow') ? t('number-invalid') : undefined}
                inputMode="numeric"
                value={shadow}
                disabled={busy}
                onChange={(event) => {
                  setShadow(event.target.value);
                  clear('shadow');
                }}
              />
              <TextField
                label={t('retouch-label')}
                help={t('retouch-help')}
                error={invalid.has('retouch') ? t('number-invalid') : undefined}
                inputMode="numeric"
                value={retouch}
                disabled={busy}
                onChange={(event) => {
                  setRetouch(event.target.value);
                  clear('retouch');
                }}
              />
            </div>
            <RadioGroup
              legend={t('mark-legend')}
              name="studio-invisible-mark"
              value={mark ? 'on' : 'off'}
              disabled={busy}
              onChange={(value) => setMark(value === 'on')}
              options={[
                { value: 'on', label: t('mark-on'), help: t('mark-on-help') },
                { value: 'off', label: t('mark-off'), help: t('mark-off-help') },
              ]}
            />
          </div>
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">{t('preview-title')}</h3>
            <div className="grid grid-cols-3 gap-3">
              {SAMPLES.map((sample) => (
                <PreviewTile
                  key={sample}
                  sample={sample}
                  backgroundHex={preview.backgroundHex}
                  fill={preview.fill}
                  shadow={preview.shadow}
                  label={t(`sample.${sample}`)}
                />
              ))}
            </div>
            <p className="text-sm text-fg-muted">{t('preview-note')}</p>
          </div>
        </div>
        {problem !== null ? (
          <Banner tone="critical">
            <p>{t(`problem.${problem}`)}</p>
          </Banner>
        ) : null}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            variant="primary"
            className="w-full sm:w-auto"
            disabled={busy || !dirty}
            loading={busy}
            loadingLabel={t('saving')}
            onClick={() => void save()}
          >
            {t('save')}
          </Button>
        </div>
        <p className="text-sm text-fg-muted">{t('applies-note')}</p>
        <p className="text-sm text-fg-muted">{t('code-note')}</p>
      </div>
    </SettingsSection>
  );
}
