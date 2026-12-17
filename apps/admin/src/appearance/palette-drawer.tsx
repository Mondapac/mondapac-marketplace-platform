'use client';

import { Banner, RadioGroup, SettingsDrawer } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useDrawerLabels } from '../settings/drawer-labels.ts';
import type { CustomDraft } from './look-form.ts';
import {
  checksOf,
  isHex,
  MAX_PALETTE_NAME,
  PALETTE_ROLES,
  type PaletteColors,
  type PaletteRole,
} from './look-types.ts';

const P = 'appearance-settings';

/**
 * The drawer that makes or edits one palette of the admin's own: a name, six colours and the colour
 * of text on the Highlight. Each colour shows its contrast ratio at once (AA or the weak ratio); a
 * palette that is not readable is not accepted and the drawer says which pair is weak. The API
 * checks the same rules again when the tab is saved. Saving the drawer only changes the tab's
 * draft; the tab's Save writes it.
 */
export function PaletteDrawer({
  open,
  initial,
  isNew,
  onClose,
  onApply,
}: {
  readonly open: boolean;
  readonly initial: CustomDraft | null;
  readonly isNew: boolean;
  readonly onClose: () => void;
  readonly onApply: (palette: CustomDraft) => void;
}) {
  const t = useTranslations(P);
  const labels = useDrawerLabels(t('colours.drawer.save'));
  const [name, setName] = useState('');
  const [colors, setColors] = useState<PaletteColors | null>(null);
  const [typed, setTyped] = useState<Readonly<Partial<Record<PaletteRole, string>>>>({});
  const [tried, setTried] = useState(false);
  const [start, setStart] = useState('');
  const alertRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || initial === null) return;
    setName(initial.name);
    setColors(initial.colors);
    setTyped({});
    setTried(false);
    setStart(JSON.stringify({ n: initial.name, c: initial.colors }));
    // Only when opened: a later re-render must not reset what was typed.
  }, [open]);

  if (initial === null || colors === null) return null;

  const checks = checksOf(colors);
  const weak = checks.filter((c) => !c.ok);
  const nameMissing = name.trim() === '';
  const badHex = PALETTE_ROLES.filter((role) => typed[role] !== undefined && !isHex(typed[role]));
  const dirty = JSON.stringify({ n: name, c: colors }) !== start;

  const setColor = (role: PaletteRole, value: string) => {
    setColors((current) =>
      current === null ? current : { ...current, [role]: value.toLowerCase() },
    );
    setTyped((current) => ({ ...current, [role]: undefined }));
  };

  function submit() {
    setTried(true);
    if (nameMissing || weak.length > 0 || badHex.length > 0 || colors === null) {
      alertRef.current?.focus();
      return;
    }
    onApply({ ...initial!, name: name.trim(), colors });
  }

  const ratio = (value: number) => `${(Math.floor(value * 10) / 10).toFixed(1)}:1`;

  return (
    <SettingsDrawer
      open={open}
      title={
        isNew
          ? t('colours.drawer.title-new')
          : t('colours.drawer.title-edit', { name: initial.name })
      }
      description={t('colours.drawer.intro')}
      onClose={onClose}
      onSubmit={submit}
      dirty={dirty}
      labels={labels}
      notice={
        tried && (nameMissing || weak.length > 0 || badHex.length > 0) ? (
          <div ref={alertRef} tabIndex={-1} className="outline-none">
            <Banner tone="critical">
              {nameMissing ? <p>{t('colours.drawer.error.name')}</p> : null}
              {badHex.length > 0 ? <p>{t('colours.drawer.error.hex')}</p> : null}
              {weak.map((check) => (
                <p key={check.role}>
                  {t(`colours.drawer.error.weak.${check.role}`, {
                    ratio: ratio(check.ratio),
                    min: check.min,
                  })}
                </p>
              ))}
            </Banner>
          </div>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-1">
        <label htmlFor="palette-name" className="text-sm font-medium text-fg">
          {t('colours.drawer.name')}
        </label>
        <input
          id="palette-name"
          name="paletteName"
          autoComplete="off"
          maxLength={MAX_PALETTE_NAME}
          value={name}
          aria-invalid={tried && nameMissing}
          onChange={(event) => setName(event.target.value)}
          className="min-h-(--mp-size-control) rounded-md border border-line-control bg-surface px-3 text-fg"
        />
      </div>
      <div className="mt-4 flex flex-col gap-3">
        {PALETTE_ROLES.map((role) => {
          const check = checks.find((c) => c.role === role)!;
          const shown = typed[role] ?? colors[role];
          const invalid = typed[role] !== undefined && !isHex(typed[role]);
          return (
            <div key={role} className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between gap-2">
                <label htmlFor={`palette-${role}`} className="text-sm font-medium text-fg">
                  {t(`role.${role}.label`)}
                </label>
                <span
                  className={`text-xs ${check.ok ? 'text-success-fg' : 'text-critical-fg'}`}
                  data-testid={`ratio-${role}`}
                >
                  {check.ok
                    ? t('colours.drawer.ratio-ok', { ratio: ratio(check.ratio) })
                    : t('colours.drawer.ratio-weak', { ratio: ratio(check.ratio), min: check.min })}
                </span>
              </div>
              <p className="text-xs text-fg-muted">{t(`role.${role}.help`)}</p>
              <div className="flex items-center gap-2" dir="ltr">
                <input
                  type="color"
                  aria-label={t('colours.drawer.picker', { role: t(`role.${role}.label`) })}
                  value={colors[role]}
                  onChange={(event) => setColor(role, event.target.value)}
                  className="size-(--mp-size-control) shrink-0 cursor-pointer rounded-md border border-line-control bg-surface p-1"
                />
                <input
                  id={`palette-${role}`}
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={7}
                  value={shown}
                  aria-invalid={invalid}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (isHex(value)) setColor(role, value);
                    else setTyped((current) => ({ ...current, [role]: value }));
                  }}
                  className="min-h-(--mp-size-control) w-32 rounded-md border border-line-control bg-surface px-3 font-mono text-fg"
                />
              </div>
            </div>
          );
        })}
        <RadioGroup
          legend={t('role.onAccent.label')}
          name="palette-on-accent"
          value={colors.onAccent}
          onChange={(value) =>
            setColors((current) =>
              current === null
                ? current
                : { ...current, onAccent: value === 'white' ? 'white' : 'text' },
            )
          }
          options={[
            { value: 'text', label: t('role.onAccent.text') },
            { value: 'white', label: t('role.onAccent.white') },
          ]}
        />
      </div>
    </SettingsDrawer>
  );
}
