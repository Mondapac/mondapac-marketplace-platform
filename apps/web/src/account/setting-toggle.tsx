/** One on/off choice of the buyer's Settings: its words and a switch that saves on change. */
export function SettingToggle({
  title,
  body,
  on,
  locked = false,
  onChange,
}: {
  readonly title: string;
  readonly body: string;
  readonly on: boolean;
  readonly locked?: boolean;
  readonly onChange?: (on: boolean) => void;
}) {
  return (
    <div className="ac-tg">
      <div>
        <b>{title}</b>
        <small>{body}</small>
      </div>
      <label className="ac-sw2">
        <input
          type="checkbox"
          role="switch"
          checked={on}
          disabled={locked}
          aria-label={title}
          onChange={(event) => onChange?.(event.target.checked)}
        />
        <i />
      </label>
    </div>
  );
}
