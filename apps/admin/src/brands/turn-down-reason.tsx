'use client';

import { TextAreaField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';

export const REASON_MAX = 500;

/** The ready reasons, by the key of their words under `brands.confirm.reason.presets`. */
const PRESETS = ['already-listed', 'not-a-brand', 'not-enough-detail'] as const;

/** The text without the ready reason it starts with; what the admin added after it stays. */
function withoutPreset(text: string, presets: readonly string[]): string {
  const used = presets.find((preset) => text.startsWith(preset));
  return used === undefined ? text.trim() : text.slice(used.length).trim();
}

/**
 * The reason of a turn-down (brands upgrade 4.2): one optional line, in a box that shows all of it,
 * with ready reasons that fill
 * it. A press puts the ready text first, in place of another ready text, and keeps what the admin
 * typed; a second press takes it off. The text stays free to edit. The seller of the proposal
 * reads it in the decision mail, so the ready texts are written to the seller.
 */
export function TurnDownReason({
  value,
  help,
  disabled = false,
  onChange,
}: {
  readonly value: string;
  readonly help: string;
  readonly disabled?: boolean;
  readonly onChange: (value: string) => void;
}) {
  const t = useTranslations('brands.confirm.reason');
  const texts = PRESETS.map((id) => t(`presets.${id}.text`));
  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label={t('presets.label')} className="flex flex-wrap gap-2">
        {PRESETS.map((id, index) => {
          const text = texts[index] ?? '';
          const pressed = value.startsWith(text);
          return (
            <button
              key={id}
              type="button"
              aria-pressed={pressed}
              disabled={disabled}
              className={`inline-flex min-h-11 items-center whitespace-nowrap rounded-full border px-3 text-sm focus-visible:outline-2 focus-visible:outline-focus sm:min-h-8 ${
                pressed
                  ? 'border-accent bg-muted font-medium text-fg'
                  : 'border-line bg-surface text-fg hover:bg-muted'
              }`}
              onClick={() => {
                const own = withoutPreset(value, texts);
                const next = pressed ? own : own === '' ? text : `${text} ${own}`;
                onChange(next.slice(0, REASON_MAX));
              }}
            >
              {t(`presets.${id}.name`)}
            </button>
          );
        })}
      </div>
      <TextAreaField
        rows={4}
        className="field-sizing-content max-h-60 min-h-24"
        label={t('label')}
        optionalLabel={t('optional')}
        help={help}
        maxLength={REASON_MAX}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value.replace(/[\r\n]+/g, ' '))}
      />
    </div>
  );
}
