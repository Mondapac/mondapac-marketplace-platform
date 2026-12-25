import { useId } from 'react';

/** One on/off choice of the buyer's Settings: its words and a switch that saves on change. */
export function SettingToggle({
  title,
  body,
  on,
  locked = false,
  busy = false,
  onChange,
}: {
  readonly title: string;
  readonly body: string;
  readonly on: boolean;
  readonly locked?: boolean;
  /** A change is being saved: shown dimmed, and it keeps the focus. */
  readonly busy?: boolean;
  readonly onChange?: (on: boolean) => void;
}) {
  const words = useId();
  return (
    <div className="ac-tg">
      <div>
        <b>{title}</b>
        <small id={words}>{body}</small>
      </div>
      <label className="ac-sw2">
        <input
          type="checkbox"
          role="switch"
          checked={on}
          disabled={locked}
          aria-label={title}
          aria-describedby={words}
          aria-disabled={busy || undefined}
          onChange={(event) => onChange?.(event.target.checked)}
        />
        <i />
      </label>
    </div>
  );
}
