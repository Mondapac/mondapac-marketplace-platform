'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { choosablePalettes, effectivePalette } from './appearance.ts';
import { applyPalette, useLook } from './appearance-client.tsx';
import type { Palette } from './preferences.ts';

/** The customer's choice of shop colours (Personalization). `onChoose` also hears each choice. */
export function PalettePicker({
  initial,
  onChoose,
}: {
  readonly initial: Palette;
  readonly onChoose?: (palette: Palette) => void;
}) {
  const t = useTranslations('personalization');
  const look = useLook();
  const choices = choosablePalettes(look);
  // A kept choice the admin no longer offers shows as the default the site now uses.
  const [palette, setPalette] = useState<Palette>(effectivePalette(look, initial).code);
  // The admin may switch buyer choice off, or offer none: no colour section then.
  if (choices.length === 0) return null;
  return (
    <fieldset className="palettes">
      <legend>{t('palette')}</legend>
      <p className="hint">{t('palette-help')}</p>
      <div className="palette-list">
        {choices.map(({ code, name, colours }) => (
          <label key={code} className="palette-option">
            <input
              type="radio"
              name="palette"
              value={code}
              checked={palette === code}
              onChange={() => {
                setPalette(code);
                applyPalette(code, look);
                onChoose?.(code);
              }}
            />
            <span className="swatches" aria-hidden="true">
              {[colours.primary, colours.secondary, colours.highlight].map((colour) => (
                <span key={colour} style={{ background: colour }} />
              ))}
            </span>
            <span className="palette-name">
              <b>{/^[A-D]$/u.test(code) ? t(`palettes.${code}`) : name}</b>
              {code === look.defaultPalette ? <small>{t('default')}</small> : null}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
